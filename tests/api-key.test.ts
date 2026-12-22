/**
 * 文件职责：API Key 生成/哈希/脱敏序列化、统一鉴权 verifyApiKey（DB 优先 + MCP_API_KEY 兼容 + 默认拒绝）、
 * 管理接口（GET/POST/PATCH/DELETE /api/api-keys）管理员鉴权与契约、以及 DEFAULT_AUTHOR 环境变量行为单测。
 */
import test from "node:test";
import assert from "node:assert/strict";
import {
  API_KEY_DISPLAY_PREFIX_LENGTH,
  API_KEY_PREFIX,
  ApiKeyAuthRecord,
  generateApiKey,
  hashApiKey,
  serializeSafeApiKey,
  verifyApiKey,
  verifyApiKeyDetailed,
} from "../src/lib/api-key";
import { COOKIE_NAME, signSession } from "../src/lib/auth";
import { prisma } from "../src/lib/prisma";
import { GET as listApiKeysGET, POST as createApiKeyPOST } from "../src/app/api/api-keys/route";
import {
  PATCH as updateApiKeyPATCH,
  DELETE as deleteApiKeyDELETE,
} from "../src/app/api/api-keys/[id]/route";
import { getDefaultAuthor } from "../src/mcp/wechat";

/**
 * 临时覆盖指定环境变量，在回调结束后恢复。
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

test("generateApiKey 与 serializeSafeApiKey 应生成高熵前缀、正确 SHA-256 哈希并剔除 keyHash", () => {
  const first = generateApiKey();
  const second = generateApiKey();

  assert.notEqual(first.rawKey, second.rawKey);
  assert.ok(first.rawKey.startsWith(API_KEY_PREFIX));
  assert.equal(first.rawKey.length, API_KEY_PREFIX.length + 64);
  assert.equal(first.keyPrefix.length, API_KEY_DISPLAY_PREFIX_LENGTH);
  assert.equal(first.keyPrefix, first.rawKey.slice(0, API_KEY_DISPLAY_PREFIX_LENGTH));
  assert.equal(first.keyHash, hashApiKey(first.rawKey));
  assert.match(first.keyHash, /^[a-f0-9]{64}$/);

  const now = new Date("2026-06-01T00:00:00.000Z");
  const safe = serializeSafeApiKey(
    {
      id: "key_1",
      name: "Claude Desktop",
      keyPrefix: first.keyPrefix,
      keyHash: first.keyHash,
      isActive: true,
      lastUsedAt: null,
      expiresAt: new Date("2026-05-01T00:00:00.000Z"),
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
      updatedAt: new Date("2026-01-01T00:00:00.000Z"),
    },
    now
  );

  assert.equal("keyHash" in safe, false);
  assert.equal(safe.isExpired, true);
  assert.equal(safe.keyPrefix, first.keyPrefix);
  assert.ok(!JSON.stringify(safe).includes(first.keyHash));
});

test("verifyApiKey 应遵循：数据库活跃未过期 Key 优先 -> MCP_API_KEY 兼容 -> 未配置默认拒绝", async () => {
  const activeKey = generateApiKey();
  const disabledKey = generateApiKey();
  const expiredKey = generateApiKey();

  const fixedNow = new Date("2026-06-01T12:00:00.000Z");
  const touched: Array<{ id: string; at: Date }> = [];

  const records = new Map<string, ApiKeyAuthRecord>([
    [
      activeKey.keyHash,
      {
        id: "k_active",
        name: "Active Key",
        keyPrefix: activeKey.keyPrefix,
        keyHash: activeKey.keyHash,
        isActive: true,
        lastUsedAt: null,
        expiresAt: new Date("2026-12-31T00:00:00.000Z"),
        createdAt: new Date("2026-01-01T00:00:00.000Z"),
        updatedAt: new Date("2026-01-01T00:00:00.000Z"),
      },
    ],
    [
      disabledKey.keyHash,
      {
        id: "k_disabled",
        name: "Disabled Key",
        keyPrefix: disabledKey.keyPrefix,
        keyHash: disabledKey.keyHash,
        isActive: false,
        lastUsedAt: null,
        expiresAt: null,
        createdAt: new Date("2026-01-01T00:00:00.000Z"),
        updatedAt: new Date("2026-01-01T00:00:00.000Z"),
      },
    ],
    [
      expiredKey.keyHash,
      {
        id: "k_expired",
        name: "Expired Key",
        keyPrefix: expiredKey.keyPrefix,
        keyHash: expiredKey.keyHash,
        isActive: true,
        lastUsedAt: null,
        expiresAt: new Date("2026-06-01T11:59:59.000Z"),
        createdAt: new Date("2026-01-01T00:00:00.000Z"),
        updatedAt: new Date("2026-01-01T00:00:00.000Z"),
      },
    ],
  ]);

  const baseDeps = {
    findByHash: async (hash: string) => records.get(hash) ?? null,
    touchLastUsedAt: async (id: string, usedAt: Date) => {
      touched.push({ id, at: usedAt });
    },
    getEnvApiKey: () => "legacy-env-secret-key-0123456789",
    now: () => fixedNow,
  };

  // 1. 活跃未过期数据库 Key 校验通过并触发 lastUsedAt 更新
  const activeRes = await verifyApiKeyDetailed(`Bearer ${activeKey.rawKey}`, baseDeps);
  assert.equal(activeRes.valid, true);
  assert.equal(activeRes.source, "database");
  assert.equal(activeRes.apiKeyId, "k_active");
  assert.equal(touched.length, 1);
  assert.equal(touched[0].id, "k_active");

  // 2. 停用或过期的数据库 Key 必须拒绝
  assert.equal(await verifyApiKey(disabledKey.rawKey, baseDeps), false);
  assert.equal(await verifyApiKey(expiredKey.rawKey, baseDeps), false);

  // 3. 兼容环境变量 MCP_API_KEY
  const envRes = await verifyApiKeyDetailed("Bearer legacy-env-secret-key-0123456789", baseDeps);
  assert.equal(envRes.valid, true);
  assert.equal(envRes.source, "env");

  // 4. 数据库无记录且环境变量为空时默认拒绝（绝不放行）
  const emptyDeps = {
    findByHash: async () => null,
    touchLastUsedAt: async () => {},
    getEnvApiKey: () => "",
    now: () => fixedNow,
  };
  assert.equal(await verifyApiKey("", emptyDeps), false);
  assert.equal(await verifyApiKey(undefined, emptyDeps), false);
  assert.equal(await verifyApiKey("wp_live_invalid", emptyDeps), false);
});

test("/api/api-keys 管理接口应仅允许管理员会话访问，且全链路不泄露 keyHash", async () => {
  await withEnv(
    {
      NODE_ENV: "test",
      AUTH_SECRET: "api-key-route-test-auth-secret-0123456789",
      MCP_API_KEY: "legacy-mcp-key-cannot-manage-keys-0123456",
    },
    async () => {
      const store: ApiKeyAuthRecord[] = [];
      const origFindMany = prisma.apiKey.findMany;
      const origFindUnique = prisma.apiKey.findUnique;
      const origCreate = prisma.apiKey.create;
      const origUpdate = prisma.apiKey.update;
      const origDelete = prisma.apiKey.delete;

      (prisma.apiKey as any).findMany = async () => [...store];
      (prisma.apiKey as any).findUnique = async ({ where }: any) =>
        store.find((item) => item.id === where.id || item.keyHash === where.keyHash) ?? null;
      (prisma.apiKey as any).create = async ({ data }: any) => {
        const now = new Date();
        const rec: ApiKeyAuthRecord = {
          id: `ak_${store.length + 1}`,
          name: data.name,
          keyPrefix: data.keyPrefix,
          keyHash: data.keyHash,
          isActive: data.isActive ?? true,
          lastUsedAt: null,
          expiresAt: data.expiresAt ?? null,
          createdAt: now,
          updatedAt: now,
        };
        store.unshift(rec);
        return rec;
      };
      (prisma.apiKey as any).update = async ({ where, data }: any) => {
        const idx = store.findIndex((item) => item.id === where.id);
        if (idx === -1) throw { code: "P2025" };
        store[idx] = { ...store[idx], ...data, updatedAt: new Date() };
        return store[idx];
      };
      (prisma.apiKey as any).delete = async ({ where }: any) => {
        const idx = store.findIndex((item) => item.id === where.id);
        if (idx === -1) throw { code: "P2025" };
        const [removed] = store.splice(idx, 1);
        return removed;
      };

      try {
        // 1. 无凭证访问 -> 401
        const unauthRes = await listApiKeysGET(new Request("http://localhost:3000/api/api-keys"));
        assert.equal(unauthRes.status, 401);

        // 2. 仅携带 API Key 访问 -> 401 admin_auth_required（禁止 API Key 管理密钥）
        const apiKeyRes = await listApiKeysGET(
          new Request("http://localhost:3000/api/api-keys", {
            headers: {
              authorization: "Bearer legacy-mcp-key-cannot-manage-keys-0123456",
            },
          })
        );
        assert.equal(apiKeyRes.status, 401);
        const apiKeyJson = await apiKeyRes.json();
        assert.equal(apiKeyJson.code, "admin_auth_required");

        // 3. 携带管理员 Session Cookie -> 完整 CRUD 流程
        const adminToken = await signSession();
        const adminCookie = `${COOKIE_NAME}=${adminToken}`;

        // POST 创建新 Key
        const createRes = await createApiKeyPOST(
          new Request("http://localhost:3000/api/api-keys", {
            method: "POST",
            headers: {
              cookie: adminCookie,
              "content-type": "application/json",
            },
            body: JSON.stringify({
              name: "Claude Desktop",
              expiresAt: "2099-12-31T00:00:00.000Z",
            }),
          })
        );
        assert.equal(createRes.status, 201);
        const createdJson = await createRes.json();
        assert.equal(createdJson.success, true);
        assert.ok(createdJson.data.key.startsWith(API_KEY_PREFIX));
        assert.equal(createdJson.data.name, "Claude Desktop");
        assert.equal("keyHash" in createdJson.data, false);
        const createdId = createdJson.data.id;

        // GET 列表绝不返回 keyHash 或历史明文 key
        const listRes = await listApiKeysGET(
          new Request("http://localhost:3000/api/api-keys", {
            headers: { cookie: adminCookie },
          })
        );
        assert.equal(listRes.status, 200);
        const listJson = await listRes.json();
        assert.equal(listJson.data.length, 1);
        assert.equal("key" in listJson.data[0], false);
        assert.equal("keyHash" in listJson.data[0], false);
        assert.equal(listJson.data[0].keyPrefix, createdJson.data.keyPrefix);

        // PATCH 重命名并停用
        const patchRes = await updateApiKeyPATCH(
          new Request(`http://localhost:3000/api/api-keys/${createdId}`, {
            method: "PATCH",
            headers: {
              cookie: adminCookie,
              "content-type": "application/json",
            },
            body: JSON.stringify({
              name: "Automation Bot",
              isActive: false,
            }),
          }),
          { params: { id: createdId } }
        );
        assert.equal(patchRes.status, 200);
        const patchJson = await patchRes.json();
        assert.equal(patchJson.data.name, "Automation Bot");
        assert.equal(patchJson.data.isActive, false);
        assert.equal("keyHash" in patchJson.data, false);

        // DELETE 永久删除
        const delRes = await deleteApiKeyDELETE(
          new Request(`http://localhost:3000/api/api-keys/${createdId}`, {
            method: "DELETE",
            headers: { cookie: adminCookie },
          }),
          { params: { id: createdId } }
        );
        assert.equal(delRes.status, 200);
        assert.equal(store.length, 0);

        // 再次删除返回 404
        const delAgainRes = await deleteApiKeyDELETE(
          new Request(`http://localhost:3000/api/api-keys/${createdId}`, {
            method: "DELETE",
            headers: { cookie: adminCookie },
          }),
          { params: { id: createdId } }
        );
        assert.equal(delAgainRes.status, 404);
      } finally {
        (prisma.apiKey as any).findMany = origFindMany;
        (prisma.apiKey as any).findUnique = origFindUnique;
        (prisma.apiKey as any).create = origCreate;
        (prisma.apiKey as any).update = origUpdate;
        (prisma.apiKey as any).delete = origDelete;
      }
    }
  );
});

test("DEFAULT_AUTHOR 环境变量未配置时默认返回空字符串，配置时返回自定义署名", async () => {
  await withEnv({ DEFAULT_AUTHOR: undefined }, () => {
    assert.equal(getDefaultAuthor(), "");
  });
  await withEnv({ DEFAULT_AUTHOR: "  OpenSource Editorial  " }, () => {
    assert.equal(getDefaultAuthor(), "OpenSource Editorial");
  });
});

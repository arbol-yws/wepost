/**
 * 文件职责：有界并发图片转链管线、批量 findMany 缓存预查、前端预览 XSS 清洗、
 * 受鉴权图片预览接口（/api/uploads/[filename]）及 MCP Query 兼容开关的自动化单元测试。
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import os from "os";
import path from "path";
import {
  computeSha256,
  runWithConcurrency,
  transferContentImagesBatch,
} from "../src/lib/wechat/image-pipeline";
import { sanitizePreviewHtml } from "../src/lib/client-sanitize";
import { extractMcpAuthKey } from "../src/mcp/config";
import { GET as uploadPreviewGET } from "../src/app/api/uploads/[filename]/route";

/** 最小合法 PNG 缓冲 */
const VALID_PNG_BUFFER = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=",
  "base64"
);

test("runWithConcurrency 应严格限制并发上限并保持返回顺序一致", async () => {
  let inFlight = 0;
  let peakInFlight = 0;
  const inputs = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

  const outputs = await runWithConcurrency(inputs, 3, async (num) => {
    inFlight++;
    peakInFlight = Math.max(peakInFlight, inFlight);
    await new Promise((r) => setTimeout(r, 15));
    inFlight--;
    return num * 10;
  });

  assert.ok(peakInFlight <= 3, `峰值并发 ${peakInFlight} 不应超过限制 3`);
  assert.ok(peakInFlight >= 2, "应当实际并发执行任务");
  assert.deepEqual(outputs, [10, 20, 30, 40, 50, 60, 70, 80, 90, 100]);
});

test("transferContentImagesBatch 应一次性批量查库消除 N+1、有界并发上传并双写 urlHash 与 contentHash", async () => {
  const cachedSrc = "https://cdn.example.com/cached.png";
  const cachedHash = computeSha256(cachedSrc);
  const newSrc1 = "https://cdn.example.com/new-1.png";
  const newSrc2 = "https://cdn.example.com/new-2.png";
  const badSrc = "https://cdn.example.com/broken.png";

  let batchFindCalls = 0;
  let peakUploads = 0;
  let activeUploads = 0;
  const upsertedHashes: string[] = [];

  const result = await transferContentImagesBatch(
    "acc_1",
    [
      cachedSrc,
      newSrc1,
      newSrc1, // 重复项应自动去重
      newSrc2,
      badSrc,
      "https://mmbiz.qpic.cn/already-wechat.jpg",
    ],
    async (_buf, filename) => {
      activeUploads++;
      peakUploads = Math.max(peakUploads, activeUploads);
      await new Promise((r) => setTimeout(r, 20));
      activeUploads--;
      return `https://mmbiz.qpic.cn/uploaded/${filename}`;
    },
    {
      concurrency: 2,
      deps: {
        findAssetsByHashes: async (_accId, hashes) => {
          batchFindCalls++;
          if (hashes.includes(cachedHash)) {
            return [
              {
                originUrlHash: cachedHash,
                wechatUrl: "https://mmbiz.qpic.cn/from-batch-cache.png",
                wechatMediaId: null,
              },
            ];
          }
          return [];
        },
        upsertAsset: async (record) => {
          upsertedHashes.push(record.originUrlHash);
        },
        loadImage: async (src) => {
          if (src === badSrc) {
            throw new Error("模拟远端 404");
          }
          return {
            buffer: Buffer.from(`bytes-of-${src}`),
            filename: path.basename(src),
          };
        },
      },
    }
  );

  // 首批 1 次批量查库 + 2 张未命中图的 contentHash 查重 = 3 次（命中图与微信图不再逐个查库）
  assert.equal(batchFindCalls, 3);
  assert.ok(peakUploads <= 2);
  assert.equal(result.urlMap.get(cachedSrc), "https://mmbiz.qpic.cn/from-batch-cache.png");
  assert.equal(result.urlMap.get(newSrc1), "https://mmbiz.qpic.cn/uploaded/new-1.png");
  assert.equal(result.urlMap.get(newSrc2), "https://mmbiz.qpic.cn/uploaded/new-2.png");
  assert.equal(
    result.urlMap.get("https://mmbiz.qpic.cn/already-wechat.jpg"),
    "https://mmbiz.qpic.cn/already-wechat.jpg"
  );
  assert.equal(result.failed.length, 1);
  assert.equal(result.failed[0].src, badSrc);
  assert.ok(result.failed[0].reason.includes("模拟远端 404"));
  // 每张新图同时写入 contentHash 与 urlHash（2 张 * 2 = 4 条映射）
  assert.equal(upsertedHashes.length, 4);
  assert.ok(upsertedHashes.includes(computeSha256(newSrc1)));
  assert.ok(upsertedHashes.includes(computeSha256(newSrc2)));
});

test("sanitizePreviewHtml 应彻底净化 XSS 并保留安全排版与本地上传预览路径", () => {
  const dirty = `
    <h2>正常标题</h2>
    <p>正常段落 <a href="javascript:alert(1)">恶意链接</a></p>
    <script>window.pwned = true;</script>
    <iframe src="https://evil.example.com"></iframe>
    <img src="/uploads/demo.png" onerror="alert(2)" />
    <img src="data:text/html;base64,PHNjcmlwdD4=" />
    <div style="background: expression(alert(3))">测试</div>
  `;

  const clean = sanitizePreviewHtml(dirty);
  assert.ok(clean.includes("<h2>正常标题</h2>"));
  assert.ok(clean.includes('src="/api/uploads/demo.png"'));
  assert.ok(!clean.includes("<script"));
  assert.ok(!clean.includes("<iframe"));
  assert.ok(!clean.includes("onerror"));
  assert.ok(!clean.includes("javascript:"));
  assert.ok(!clean.includes("data:text/html"));
  assert.ok(!clean.includes("expression("));
});

test("GET /api/uploads/[filename] 应校验鉴权、阻断路径穿越并安全输出图片流", async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "wepost-preview-test-"));
  fs.writeFileSync(path.join(tempDir, "valid.png"), VALID_PNG_BUFFER);

  const prevImageDir = process.env.IMAGE_DIR;
  const prevKey = process.env.MCP_API_KEY;
  process.env.IMAGE_DIR = tempDir;
  process.env.MCP_API_KEY = "preview-test-key-0123456789";

  try {
    // 1. 未鉴权返回 401
    const unauth = await uploadPreviewGET(
      new Request("http://localhost:3000/api/uploads/valid.png"),
      { params: { filename: "valid.png" } }
    );
    assert.equal(unauth.status, 401);

    // 2. 路径穿越返回 400
    const traversal = await uploadPreviewGET(
      new Request("http://localhost:3000/api/uploads/..%2F.env", {
        headers: { authorization: "Bearer preview-test-key-0123456789" },
      }),
      { params: { filename: "../.env" } }
    );
    assert.equal(traversal.status, 400);

    // 3. 鉴权后正常读取合法 PNG 并携带 nosniff 头
    const ok = await uploadPreviewGET(
      new Request("http://localhost:3000/api/uploads/valid.png", {
        headers: { authorization: "Bearer preview-test-key-0123456789" },
      }),
      { params: { filename: "valid.png" } }
    );
    assert.equal(ok.status, 200);
    assert.equal(ok.headers.get("content-type"), "image/png");
    assert.equal(ok.headers.get("x-content-type-options"), "nosniff");
  } finally {
    if (prevImageDir === undefined) delete process.env.IMAGE_DIR;
    else process.env.IMAGE_DIR = prevImageDir;
    if (prevKey === undefined) delete process.env.MCP_API_KEY;
    else process.env.MCP_API_KEY = prevKey;
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test("MCP_ALLOW_QUERY_AUTH 默认关闭拒绝 Query 鉴权，显式开启时兼容提取", () => {
  const prev = process.env.MCP_ALLOW_QUERY_AUTH;
  try {
    delete process.env.MCP_ALLOW_QUERY_AUTH;
    assert.equal(
      extractMcpAuthKey({ headers: {}, query: { apiKey: "q-key" }, path: "/mcp" }),
      undefined
    );
    assert.equal(
      extractMcpAuthKey({
        headers: { authorization: "Bearer h-key" },
        query: { apiKey: "q-key" },
        path: "/mcp",
      }),
      "Bearer h-key"
    );

    process.env.MCP_ALLOW_QUERY_AUTH = "true";
    assert.equal(
      extractMcpAuthKey({ headers: {}, query: { apiKey: "q-key" }, path: "/mcp" }),
      "q-key"
    );
  } finally {
    if (prev === undefined) delete process.env.MCP_ALLOW_QUERY_AUTH;
    else process.env.MCP_ALLOW_QUERY_AUTH = prev;
  }
});

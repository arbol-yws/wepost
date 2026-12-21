/**
 * 文件职责：Markdown 渲染与 XSS 净化、AccessToken 并发去重锁与 40001 自动重试、
 * 微信发布状态码 0~6 映射与 publishId 回写条件、分页 NaN 容错及 MCP 无参/越界调用测试。
 */
import test from "node:test";
import assert from "node:assert/strict";
import axios from "axios";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { CallToolRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import {
  applyWechatInlineStyles,
  simpleMarkdownToHtml,
} from "../src/mcp/markdown";
import {
  WechatApiError,
  clearTokenRefreshLocks,
  executeWithTokenRetry,
  getSharedAccessToken,
  mapWechatPublishStatus,
} from "../src/lib/wechat/token-manager";
import { parsePaginationParams } from "../src/lib/pagination";
import { registerMcpTools, validateListDraftsPagination } from "../src/mcp/tools";
import { WeChatService } from "../src/mcp/wechat";
import { prisma } from "../src/lib/prisma";

test("Markdown 含代码块 <div> 时应正常渲染，且严格净化 <script> 与 onerror XSS", () => {
  const md = [
    "# 示例标题",
    "",
    "正文包含 **加粗** 和示例 HTML 代码块：",
    "",
    "```html",
    "<div class=\"demo\"><p>Hello</p></div>",
    "```",
    "",
    "<script>alert('xss')</script>",
    "<iframe src=\"https://evil.example.com\"></iframe>",
    "<img src=\"https://example.com/a.png\" onerror=\"alert(1)\" />",
    "<a href=\"javascript:alert(2)\">点击</a>",
  ].join("\n");

  const html = simpleMarkdownToHtml(md);

  // 确认没有因为代码块内出现 <div>/<p> 而跳过 Markdown 解析
  assert.ok(html.includes("<h1>示例标题</h1>"), "应正常渲染 Markdown 标题");
  assert.ok(html.includes("<strong>加粗</strong>"), "应正常渲染 Markdown 加粗");
  assert.ok(html.includes("<pre><code"), "应正常渲染围栏代码块");
  assert.ok(html.includes("&lt;div"), "代码块内的 HTML 标签应正确转义");

  // 确认 XSS 载荷全部被净化
  assert.ok(!html.includes("<script"), "必须移除 script 标签");
  assert.ok(!html.includes("<iframe"), "必须移除 iframe 标签");
  assert.ok(!html.includes("onerror"), "必须移除 onerror 事件属性");
  assert.ok(!html.includes("javascript:"), "必须移除 javascript: 伪协议");

  // 确认内联样式正常注入
  const styled = applyWechatInlineStyles(html);
  assert.ok(styled.includes("font-size: 22px"));
});

test("AccessToken 并发刷新去重锁应合并并发请求，且 40001 自动强刷重试恰好 1 次", async () => {
  clearTokenRefreshLocks();

  let stableTokenCalls = 0;
  let savedToken = "";

  const mockDeps = {
    findAccountByAppid: async () => ({
      id: "acc_token_1",
      appid: "wx_concurrent_test",
      appsecret: "secret_xyz",
      authType: "direct",
      accessToken: null,
      tokenExpiresAt: null,
    }),
    saveAccountToken: async (_id: string, token: string) => {
      savedToken = token;
    },
    requestStableToken: async (_appid: string, _secret: string, forceRefresh: boolean) => {
      stableTokenCalls++;
      await new Promise((r) => setTimeout(r, 30));
      return {
        access_token: forceRefresh ? "fresh_token_2" : "stable_token_1",
        expires_in: 7200,
      };
    },
  };

  // 10 个并发请求应共享同一笔 stable_token 刷新请求
  const results = await Promise.all(
    Array.from({ length: 10 }, () =>
      getSharedAccessToken("wx_concurrent_test", { deps: mockDeps })
    )
  );
  assert.equal(stableTokenCalls, 1, "并发刷新必须合并为 1 次微信请求");
  assert.equal(savedToken, "stable_token_1");
  assert.ok(results.every((t) => t === "stable_token_1"));

  // 验证 40001 自动强刷 Token 重试 1 次成功
  let execCalls = 0;
  const tokenHistory: boolean[] = [];
  const retryResult = await executeWithTokenRetry(
    async (forceRefresh) => {
      tokenHistory.push(forceRefresh);
      return forceRefresh ? "new_token" : "stale_token";
    },
    async (token) => {
      execCalls++;
      if (token === "stale_token") {
        throw new WechatApiError("测试调用", 40001, "invalid credential");
      }
      return { ok: true, usedToken: token };
    }
  );
  assert.equal(execCalls, 2);
  assert.deepEqual(tokenHistory, [false, true]);
  assert.deepEqual(retryResult, { ok: true, usedToken: "new_token" });

  // 若刷新后仍然返回 40001，严格只重试 1 次后抛错，禁止死循环
  let failExecCalls = 0;
  await assert.rejects(
    () =>
      executeWithTokenRetry(
        async (force) => (force ? "new_bad_token" : "old_bad_token"),
        async () => {
          failExecCalls++;
          throw new WechatApiError("测试调用", 40001, "still invalid");
        }
      ),
    WechatApiError
  );
  assert.equal(failExecCalls, 2);

  // 非 Token 错误（如 45009）不应触发 Token 重试
  let nonTokenCalls = 0;
  await assert.rejects(
    () =>
      executeWithTokenRetry(
        async () => "ok_token",
        async () => {
          nonTokenCalls++;
          throw new WechatApiError("测试调用", 45009, "api freq out of limit");
        }
      ),
    WechatApiError
  );
  assert.equal(nonTokenCalls, 1);
});

test("getPublishStatus 应完整映射状态码 0~6 并严格按 (accountId, publishId) 回写数据库", async () => {
  assert.equal(mapWechatPublishStatus(0).syncStatus, "published");
  assert.equal(mapWechatPublishStatus(1).syncStatus, "publishing");
  assert.equal(mapWechatPublishStatus(2).syncStatus, "failed");
  assert.equal(mapWechatPublishStatus(3).syncStatus, "failed");
  assert.equal(mapWechatPublishStatus(4).syncStatus, "failed");
  assert.ok(mapWechatPublishStatus(4).statusDesc.includes("平台审核不通过"));
  assert.equal(mapWechatPublishStatus(5).syncStatus, "failed");
  assert.ok(mapWechatPublishStatus(5).statusDesc.includes("用户已删除"));
  assert.equal(mapWechatPublishStatus(6).syncStatus, "failed");
  assert.ok(mapWechatPublishStatus(6).statusDesc.includes("系统封禁"));

  // 验证 WeChatService.getPublishStatus 按 { accountId, publishId } 执行 prisma.article.updateMany
  const service = WeChatService.getInstance();
  const origGetAccount = service.getAccount.bind(service);
  const origGetAccessToken = service.getAccessToken.bind(service);
  const origAxiosPost = axios.post;
  const origUpdateMany = prisma.article.updateMany;

  const capturedUpdates: any[] = [];
  (service as any).getAccount = async () => ({ id: "acc_pub_1", appid: "wx_pub" });
  (service as any).getAccessToken = async () => "valid_token";
  (axios as any).post = async () => ({
    data: {
      errcode: 0,
      publish_status: 0,
      article_id: "art_final_999",
      article_detail: {
        item: [{ article_url: "https://mp.weixin.qq.com/s/test-permanent-link" }],
      },
    },
  });
  (prisma.article as any).updateMany = async (args: any) => {
    capturedUpdates.push(args);
    return { count: 1 };
  };

  try {
    const res = await service.getPublishStatus({
      appid: "wx_pub",
      publish_id: "pub_task_12345",
    });

    assert.equal(res.publish_status, 0);
    assert.equal(res.article_id, "art_final_999");
    assert.equal(res.article_url, "https://mp.weixin.qq.com/s/test-permanent-link");
    assert.equal(capturedUpdates.length, 1);
    assert.deepEqual(capturedUpdates[0].where, {
      accountId: "acc_pub_1",
      publishId: "pub_task_12345",
    });
    assert.equal(capturedUpdates[0].data.syncStatus, "published");
    assert.equal(capturedUpdates[0].data.publishedArticleId, "art_final_999");
    assert.equal(
      capturedUpdates[0].data.wechatUrl,
      "https://mp.weixin.qq.com/s/test-permanent-link"
    );
  } finally {
    (service as any).getAccount = origGetAccount;
    (service as any).getAccessToken = origGetAccessToken;
    (axios as any).post = origAxiosPost;
    (prisma.article as any).updateMany = origUpdateMany;
  }
});

test("分页参数解析应对 NaN、负数与超大 pageSize 做安全容错", () => {
  assert.deepEqual(parsePaginationParams("abc", "xyz"), {
    page: 1,
    pageSize: 6,
    skip: 0,
  });
  assert.deepEqual(parsePaginationParams("-5", "0"), {
    page: 1,
    pageSize: 6,
    skip: 0,
  });
  assert.deepEqual(parsePaginationParams("3", "9999"), {
    page: 3,
    pageSize: 100,
    skip: 200,
  });
  assert.deepEqual(parsePaginationParams("2", "12"), {
    page: 2,
    pageSize: 12,
    skip: 12,
  });
});

test("MCP 无参调用 list_accounts 应正常返回，list_drafts 越界参数应抛 InvalidParams", async () => {
  const fakeService = {
    listConfiguredAccounts: async () => [
      {
        id: "acc_1",
        name: "测试号",
        appid: "wx_test_001",
        accountType: "service",
        authStatus: "active",
      },
    ],
  } as unknown as WeChatService;

  const server = new Server(
    { name: "test-mcp", version: "1.0.0" },
    { capabilities: { tools: {} } }
  );
  registerMcpTools(server, fakeService);

  // @ts-expect-error 访问内部已注册请求处理器进行直接单测
  const callHandler = server._requestHandlers.get(CallToolRequestSchema.shape.method.value);
  assert.ok(callHandler, "应注册 tools/call 处理器");

  // 1. arguments 省略（undefined）调用 list_accounts 必须正常返回
  const result = await callHandler(
    {
      method: "tools/call",
      params: { name: "list_accounts" },
    },
    {}
  );
  assert.ok(!result.isError);
  const parsed = JSON.parse(result.content[0].text);
  assert.equal(parsed.total, 1);
  assert.equal(parsed.accounts[0].appid, "wx_test_001");

  // 2. list_drafts 分页越界校验
  assert.deepEqual(validateListDraftsPagination(0, 20), { offset: 0, count: 20 });
  assert.throws(() => validateListDraftsPagination(-1, 10), /offset/);
  assert.throws(() => validateListDraftsPagination(0, 0), /count/);
  assert.throws(() => validateListDraftsPagination(0, 21), /count/);
  assert.throws(() => validateListDraftsPagination(1.5, 10), /offset/);
});

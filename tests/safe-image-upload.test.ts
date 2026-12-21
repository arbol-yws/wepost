/**
 * 文件职责：安全图片加载模块与 /api/upload 上传接口自动化测试，
 * 覆盖路径穿越拦截、软链逃逸拦截、SSRF 内网/云元数据 IP 拦截、图片魔数与体积上限校验。
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import os from "os";
import path from "path";
import {
  MAX_IMAGE_SIZE_BYTES,
  detectImageType,
  isPrivateOrReservedIp,
  loadSafeImage,
  resolveSafeLocalImagePath,
  validateImageExtension,
  validateRemoteImageUrl,
} from "../src/lib/safe-image";
import { POST as uploadPOST } from "../src/app/api/upload/route";

/** 合法 1x1 PNG 文件头与最小有效二进制载荷 */
const VALID_PNG_BUFFER = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=",
  "base64"
);

/** 合法 JPEG 最小头部字节（满足 12 字节长度与 FF D8 FF 魔数） */
const VALID_JPEG_BUFFER = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
]);

test("本地路径安全解析应拦截目录穿越、绝对越界路径与目录外符号链接", () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "wepost-img-test-"));
  const imageDir = path.join(tempRoot, "images");
  const outsideFile = path.join(tempRoot, "secret.env");
  fs.mkdirSync(imageDir, { recursive: true });
  fs.writeFileSync(outsideFile, "SECRET=123");

  const validFile = path.join(imageDir, "ok.png");
  fs.writeFileSync(validFile, VALID_PNG_BUFFER);

  const symlinkPath = path.join(imageDir, "escape.png");
  fs.symlinkSync(outsideFile, symlinkPath);

  try {
    // 合法白名单目录文件及 /uploads/ 前缀应放行
    const resolved1 = resolveSafeLocalImagePath("ok.png", imageDir);
    assert.equal(resolved1, fs.realpathSync(validFile));
    const resolved2 = resolveSafeLocalImagePath("/uploads/ok.png", imageDir);
    assert.equal(resolved2, fs.realpathSync(validFile));

    // 目录穿越与越界绝对路径必须拦截
    assert.throws(() => resolveSafeLocalImagePath("../secret.env", imageDir), /安全拦截/);
    assert.throws(() => resolveSafeLocalImagePath("../../.env", imageDir), /安全拦截/);
    assert.throws(() => resolveSafeLocalImagePath("/etc/passwd", imageDir), /安全拦截/);
    assert.throws(() => resolveSafeLocalImagePath("/app/.env", imageDir), /安全拦截/);
    assert.throws(() => resolveSafeLocalImagePath("escape.png", imageDir), /安全拦截/);
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test("SSRF 防护应拦截回环、私网、云元数据 IP 及解析到私网的域名", async () => {
  // 直接 IP 网段判定
  const blockedIps = [
    "127.0.0.1",
    "127.255.255.254",
    "10.0.0.1",
    "172.16.0.1",
    "172.31.255.255",
    "192.168.1.1",
    "169.254.169.254",
    "0.0.0.0",
    "::1",
    "::ffff:127.0.0.1",
    "::ffff:169.254.169.254",
    "fc00::1",
    "fd12:3456::1",
    "fe80::1",
  ];
  for (const ip of blockedIps) {
    assert.equal(isPrivateOrReservedIp(ip), true, `应当拦截私网/保留 IP: ${ip}`);
  }

  // 公网 IP 应放行
  assert.equal(isPrivateOrReservedIp("8.8.8.8"), false);
  assert.equal(isPrivateOrReservedIp("93.184.216.34"), false);

  // URL 校验：拦截私网字面量、非 http 协议与本地主机名
  await assert.rejects(() => validateRemoteImageUrl("http://127.0.0.1/a.png"), /安全拦截/);
  await assert.rejects(
    () => validateRemoteImageUrl("http://169.254.169.254/latest/meta-data/"),
    /安全拦截/
  );
  await assert.rejects(() => validateRemoteImageUrl("http://10.0.0.1/internal.jpg"), /安全拦截/);
  await assert.rejects(() => validateRemoteImageUrl("http://localhost:3000/a.png"), /安全拦截/);
  await assert.rejects(() => validateRemoteImageUrl("file:///etc/passwd"), /不允许的图片 URL 协议/);

  // DNS 解析出内网 IP 时必须拦截
  await assert.rejects(
    () =>
      validateRemoteImageUrl("https://evil-rebind.example.com/a.png", async () => [
        { address: "10.0.0.5", family: 4 },
      ]),
    /非公网 IP/
  );

  // DNS 解析全部为公网 IP 时通过
  const ok = await validateRemoteImageUrl("https://cdn.example.com/pic.png", async () => [
    { address: "93.184.216.34", family: 4 },
  ]);
  assert.deepEqual(ok.addresses, ["93.184.216.34"]);
});

test("图片魔数、扩展名与 /api/upload 接口安全校验", async () => {
  // 魔数识别
  assert.deepEqual(detectImageType(VALID_PNG_BUFFER), { mime: "image/png", ext: "png" });
  assert.deepEqual(detectImageType(VALID_JPEG_BUFFER), { mime: "image/jpeg", ext: "jpg" });
  assert.equal(detectImageType(Buffer.from("<script>alert(1)</script>")), null);

  // 扩展名白名单
  assert.equal(validateImageExtension("photo.PNG"), ".png");
  assert.throws(() => validateImageExtension("shell.sh"), /不支持的图片扩展名/);
  assert.throws(() => validateImageExtension("xss.svg"), /不支持的图片扩展名/);

  // loadSafeImage 拒绝伪造 Base64 非图片数据
  await assert.rejects(
    () =>
      loadSafeImage(
        `data:image/png;base64,${Buffer.from("not-an-image-at-all").toString("base64")}`
      ),
    /不是合法的/
  );

  // /api/upload 纵深鉴权与文件校验测试
  const tempUploadDir = fs.mkdtempSync(path.join(os.tmpdir(), "wepost-upload-test-"));
  const prevImageDir = process.env.IMAGE_DIR;
  const prevMcpKey = process.env.MCP_API_KEY;
  process.env.IMAGE_DIR = tempUploadDir;
  process.env.MCP_API_KEY = "upload-test-api-key-9876543210";

  try {
    // 1. 未鉴权请求返回 401
    const unauthForm = new FormData();
    unauthForm.append("file", new Blob([VALID_PNG_BUFFER], { type: "image/png" }), "a.png");
    const unauthRes = await uploadPOST(
      new Request("http://localhost:3000/api/upload", {
        method: "POST",
        body: unauthForm,
      })
    );
    assert.equal(unauthRes.status, 401);

    // 2. 伪造 .jpg 扩展名但正文为文本返回 422
    const fakeForm = new FormData();
    fakeForm.append(
      "file",
      new Blob([Buffer.from("<html>not a jpeg</html>")], { type: "image/jpeg" }),
      "fake.jpg"
    );
    const fakeRes = await uploadPOST(
      new Request("http://localhost:3000/api/upload", {
        method: "POST",
        headers: { authorization: "Bearer upload-test-api-key-9876543210" },
        body: fakeForm,
      })
    );
    assert.equal(fakeRes.status, 422);
    const fakeBody = await fakeRes.json();
    assert.equal(fakeBody.code, "invalid_file_type");

    // 3. 超过 10MB 体积返回 413
    const hugeBuffer = Buffer.alloc(MAX_IMAGE_SIZE_BYTES + 16, 0x41);
    VALID_PNG_BUFFER.copy(hugeBuffer, 0, 0, 12);
    const hugeForm = new FormData();
    hugeForm.append("file", new Blob([hugeBuffer], { type: "image/png" }), "huge.png");
    const hugeRes = await uploadPOST(
      new Request("http://localhost:3000/api/upload", {
        method: "POST",
        headers: { authorization: "Bearer upload-test-api-key-9876543210" },
        body: hugeForm,
      })
    );
    assert.equal(hugeRes.status, 413);
    const hugeBody = await hugeRes.json();
    assert.equal(hugeBody.code, "file_too_large");

    // 4. 合法 PNG 上传成功且仅返回相对路径（不泄露服务器绝对路径）
    const okForm = new FormData();
    okForm.append("file", new Blob([VALID_PNG_BUFFER], { type: "image/png" }), "ok.png");
    const okRes = await uploadPOST(
      new Request("http://localhost:3000/api/upload", {
        method: "POST",
        headers: { authorization: "Bearer upload-test-api-key-9876543210" },
        body: okForm,
      })
    );
    assert.equal(okRes.status, 200);
    const okBody = await okRes.json();
    assert.equal(okBody.success, true);
    assert.ok(okBody.data.relativePath.startsWith("/uploads/"));
    assert.equal("filePath" in okBody.data, false);
    assert.ok(!JSON.stringify(okBody).includes(tempUploadDir));
  } finally {
    if (prevImageDir === undefined) delete process.env.IMAGE_DIR;
    else process.env.IMAGE_DIR = prevImageDir;
    if (prevMcpKey === undefined) delete process.env.MCP_API_KEY;
    else process.env.MCP_API_KEY = prevMcpKey;
    fs.rmSync(tempUploadDir, { recursive: true, force: true });
  }
});

/**
 * 文件职责：提供 Web 与 MCP 共用的安全图片加载、下载与上传校验模块，
 * 防护任意本地文件读取（目录穿越/符号链接逃逸）、SSRF 内网探测、超大文件 DoS 与伪造文件类型上传。
 */
import fs from "fs";
import path from "path";
import dns from "dns";
import net from "net";
import axios from "axios";

/** 单张图片允许的最大字节数（10 MB） */
export const MAX_IMAGE_SIZE_BYTES = 10 * 1024 * 1024;

/** 远端图片下载超时时间（单位：毫秒，30 秒） */
export const IMAGE_FETCH_TIMEOUT_MS = 30_000;

/** 远端图片下载允许的最大安全重定向次数 */
export const MAX_IMAGE_REDIRECTS = 5;

/** 允许上传与读取的图片文件扩展名白名单 */
export const ALLOWED_IMAGE_EXTENSIONS = new Set([
  ".jpg",
  ".jpeg",
  ".png",
  ".gif",
  ".webp",
]);

/**
 * 魔数探测识别出的图片格式元数据。
 */
export interface DetectedImageType {
  /** 标准 MIME 类型（如 image/jpeg） */
  mime: string;
  /** 规范文件扩展名（不含点号，如 jpg/png/gif/webp） */
  ext: string;
}

/**
 * 安全图片加载结果结构。
 */
export interface LoadedSafeImage {
  /** 图片二进制内容 */
  buffer: Buffer;
  /** 图片真实 MIME 类型 */
  mime: string;
  /** 安全文件名 */
  filename: string;
  /** 规范扩展名（不含点号） */
  ext: string;
}

/**
 * DNS 解析函数签名，支持单测注入模拟解析结果。
 */
export type DnsLookupFn = (
  hostname: string
) => Promise<Array<{ address: string; family: number }>>;

/**
 * 远端 URL 安全校验结果。
 */
export interface ValidatedRemoteUrl {
  /** 解析后的标准 URL 对象 */
  url: URL;
  /** DNS 解析得到的全部公网 IP 地址列表 */
  addresses: string[];
}

/**
 * 安全图片加载可选配置项。
 */
export interface LoadSafeImageOptions {
  /** 是否允许读取本地 IMAGE_DIR 目录下的文件（默认 true） */
  allowLocal?: boolean;
  /** 自定义本地图片白名单根目录，默认取 IMAGE_DIR 或 <cwd>/data/images */
  baseDir?: string;
  /** 可选自定义 DNS 解析函数（用于单元测试） */
  dnsLookup?: DnsLookupFn;
}

/**
 * 获取本地图片白名单根目录的绝对路径。
 * @param baseDir 可选覆盖目录路径
 * @returns 目录绝对路径
 */
export function getImageBaseDir(baseDir?: string): string {
  return path.resolve(
    baseDir || process.env.IMAGE_DIR || path.resolve(process.cwd(), "data/images")
  );
}

/**
 * 通过文件头魔数（Magic Bytes）检测图片真实格式，支持 JPEG、PNG、GIF、WebP。
 * @param buffer 待检测的二进制数据
 * @returns 合法图片返回类型信息，否则返回 null
 */
export function detectImageType(buffer: Buffer): DetectedImageType | null {
  if (!buffer || buffer.length < 12) {
    return null;
  }

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { mime: "image/jpeg", ext: "jpg" };
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return { mime: "image/png", ext: "png" };
  }

  // GIF: GIF87a / GIF89a
  const gifHeader = buffer.subarray(0, 6).toString("ascii");
  if (gifHeader === "GIF87a" || gifHeader === "GIF89a") {
    return { mime: "image/gif", ext: "gif" };
  }

  // WebP: RIFF....WEBP
  const riff = buffer.subarray(0, 4).toString("ascii");
  const webp = buffer.subarray(8, 12).toString("ascii");
  if (riff === "RIFF" && webp === "WEBP") {
    return { mime: "image/webp", ext: "webp" };
  }

  return null;
}

/**
 * 校验文件名扩展名是否在图片白名单内，返回规范小写扩展名（含点号）。
 * @param filename 原始文件名
 * @returns 合法扩展名（如 .jpg），不合法则抛出异常
 */
export function validateImageExtension(filename: string): string {
  const ext = path.extname(filename || "").toLowerCase();
  if (!ALLOWED_IMAGE_EXTENSIONS.has(ext)) {
    throw new Error(
      `不支持的图片扩展名 "${ext || "无"}"，仅允许: ${Array.from(ALLOWED_IMAGE_EXTENSIONS).join(", ")}`
    );
  }
  return ext;
}

/**
 * 判断单个 IPv4 地址是否属于回环、私网、链路本地、云元数据或其他非公网保留网段。
 * @param ipv4 标准点分十进制 IPv4 字符串
 * @returns 属于私网或保留地址返回 true
 */
function isPrivateOrReservedIpv4(ipv4: string): boolean {
  const parts = ipv4.split(".").map((n) => Number.parseInt(n, 10));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;

  // 0.0.0.0/8 (本网络/未指定)
  if (a === 0) return true;
  // 10.0.0.0/8 (私网 A 类)
  if (a === 10) return true;
  // 100.64.0.0/10 (运营商级 NAT CGNAT)
  if (a === 100 && b >= 64 && b <= 127) return true;
  // 127.0.0.0/8 (回环地址)
  if (a === 127) return true;
  // 169.254.0.0/16 (链路本地 / 云厂商元数据服务如 169.254.169.254)
  if (a === 169 && b === 254) return true;
  // 172.16.0.0/12 (私网 B 类)
  if (a === 172 && b >= 16 && b <= 31) return true;
  // 192.0.0.0/24 & 192.0.2.0/24 (IETF 协议保留与文档网段)
  if (a === 192 && b === 0 && (parts[2] === 0 || parts[2] === 2)) return true;
  // 192.168.0.0/16 (私网 C 类)
  if (a === 192 && b === 168) return true;
  // 198.18.0.0/15 (基准测试网段)
  if (a === 198 && (b === 18 || b === 19)) return true;
  // 224.0.0.0/4 (组播) 及 240.0.0.0/4 (保留/广播)
  if (a >= 224) return true;

  return false;
}

/**
 * 判断 IPv4 或 IPv6 地址是否属于内网、回环、链路本地或云元数据等禁止访问的地址范围。
 * @param rawIp 待检测 IP 字符串
 * @returns 若为禁止访问的私网/保留地址返回 true
 */
export function isPrivateOrReservedIp(rawIp: string): boolean {
  if (!rawIp || typeof rawIp !== "string") {
    return true;
  }

  // 去除 IPv6 可能携带的网卡作用域后缀（如 fe80::1%en0）与方括号
  const ip = rawIp.trim().replace(/^\[|\]$/g, "").split("%")[0].toLowerCase();
  const ipVersion = net.isIP(ip);

  if (ipVersion === 4) {
    return isPrivateOrReservedIpv4(ip);
  }

  if (ipVersion === 6) {
    // 未指定 :: 与回环 ::1
    if (ip === "::" || ip === "::1") {
      return true;
    }

    // 处理 IPv4-mapped IPv6（点分形式 ::ffff:127.0.0.1）
    if (ip.startsWith("::ffff:")) {
      const mapped = ip.slice("::ffff:".length);
      if (net.isIP(mapped) === 4) {
        return isPrivateOrReservedIpv4(mapped);
      }
      // 处理十六进制形式 ::ffff:7f00:1
      const hexParts = mapped.split(":");
      if (hexParts.length === 2) {
        const hi = Number.parseInt(hexParts[0], 16);
        const lo = Number.parseInt(hexParts[1], 16);
        if (Number.isFinite(hi) && Number.isFinite(lo)) {
          const v4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
          return isPrivateOrReservedIpv4(v4);
        }
      }
      return true;
    }

    // 处理 6to4 (2002::/16) 等隧道或保留前缀：先展开首段判断
    const firstHextet = ip.split(":")[0] || "0";
    const firstVal = Number.parseInt(firstHextet, 16);
    if (!Number.isFinite(firstVal)) {
      return true;
    }

    // fc00::/7 (唯一本地地址 ULA: fc00..fdff)
    if ((firstVal & 0xfe00) === 0xfc00) {
      return true;
    }
    // fe80::/10 (链路本地地址: fe80..febf)
    if ((firstVal & 0xffc0) === 0xfe80) {
      return true;
    }
    // ff00::/8 (组播)
    if ((firstVal & 0xff00) === 0xff00) {
      return true;
    }
    // 100::/64 (丢弃前缀) 或 2001:db8::/32 (文档前缀)
    if (ip.startsWith("100::") || ip.startsWith("2001:db8:")) {
      return true;
    }
    // 兼容全部为 0 或 0:0:...:1 的未压缩回环/未指定写法
    if (/^(0+:){6,7}0*1?$/.test(ip)) {
      return true;
    }

    return false;
  }

  // 无法识别的非法 IP 字符串一律按不安全拒绝
  return true;
}

/**
 * 默认的系统 DNS 解析包装函数（返回全部 A/AAAA 解析记录）。
 * @param hostname 目标主机名
 * @returns 解析到的 IP 记录数组
 */
async function defaultDnsLookup(
  hostname: string
): Promise<Array<{ address: string; family: number }>> {
  return dns.promises.lookup(hostname, { all: true, verbatim: true });
}

/**
 * 校验远端图片 URL 的协议与 DNS 解析结果，拦截所有指向内网/回环/元数据地址的 SSRF 请求。
 * @param urlStr 远端 URL 字符串
 * @param dnsLookup 可选自定义 DNS 解析函数
 * @returns 通过校验的 URL 对象及解析得到的公网 IP 列表
 */
export async function validateRemoteImageUrl(
  urlStr: string,
  dnsLookup: DnsLookupFn = defaultDnsLookup
): Promise<ValidatedRemoteUrl> {
  let parsed: URL;
  try {
    parsed = new URL(urlStr);
  } catch {
    throw new Error(`非法的图片 URL: ${urlStr}`);
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`不允许的图片 URL 协议 "${parsed.protocol}"，仅允许 http/https`);
  }

  if (parsed.username || parsed.password) {
    throw new Error("不允许在图片 URL 中携带认证凭据");
  }

  const hostname = parsed.hostname.toLowerCase();
  if (!hostname) {
    throw new Error("图片 URL 缺少有效主机名");
  }

  // 显式拦截常见本机及内网特殊域名
  if (
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".local") ||
    hostname.endsWith(".internal")
  ) {
    throw new Error(`安全拦截：禁止访问本地或内网域名 (${hostname})`);
  }

  // 若主机名本身即为 IP 字面量（含 IPv6 方括号），直接做网段校验
  const cleanHost = hostname.replace(/^\[|\]$/g, "");
  if (net.isIP(cleanHost) !== 0) {
    if (isPrivateOrReservedIp(cleanHost)) {
      throw new Error(`安全拦截：禁止访问私网、回环或保留 IP 地址 (${cleanHost})`);
    }
    return { url: parsed, addresses: [cleanHost] };
  }

  // 通过 DNS 解析获取全部 IP 地址并逐一校验
  let records: Array<{ address: string; family: number }>;
  try {
    records = await dnsLookup(cleanHost);
  } catch (err: any) {
    throw new Error(`无法解析图片主机域名 ${cleanHost}: ${err?.message || String(err)}`);
  }

  if (!records || records.length === 0) {
    throw new Error(`图片主机域名未解析到有效 IP: ${cleanHost}`);
  }

  for (const record of records) {
    if (isPrivateOrReservedIp(record.address)) {
      throw new Error(
        `安全拦截：域名 ${cleanHost} 解析到非公网 IP (${record.address})，已拒绝请求`
      );
    }
  }

  return {
    url: parsed,
    addresses: records.map((r) => r.address),
  };
}

/**
 * 校验并解析本地图片路径，强制限制仅能访问白名单 IMAGE_DIR 目录内部文件。
 * 使用 fs.realpathSync 解析符号链接与相对段，彻底阻断 `..` 目录穿越与绝对路径越界读取。
 * @param inputPath 输入的本地文件名、`/uploads/<name>` 或路径
 * @param baseDir 可选白名单目录覆盖值
 * @returns 经 realpath 校验后的安全绝对路径
 */
export function resolveSafeLocalImagePath(inputPath: string, baseDir?: string): string {
  if (!inputPath || typeof inputPath !== "string") {
    throw new Error("本地图片路径不能为空");
  }

  if (inputPath.includes("\0")) {
    throw new Error("安全拦截：本地图片路径包含非法空字节");
  }

  const configuredBaseDir = getImageBaseDir(baseDir);
  if (!fs.existsSync(configuredBaseDir)) {
    fs.mkdirSync(configuredBaseDir, { recursive: true });
  }
  const realBaseDir = fs.realpathSync(configuredBaseDir);
  const realBasePrefix = realBaseDir.endsWith(path.sep)
    ? realBaseDir
    : `${realBaseDir}${path.sep}`;

  // 支持前端/上传接口返回的 `/uploads/<filename>` 与 `/api/uploads/<filename>` 逻辑前缀
  let normalizedInput = inputPath.trim();
  if (normalizedInput.startsWith("/api/uploads/")) {
    normalizedInput = normalizedInput.slice("/api/uploads/".length);
  } else if (normalizedInput.startsWith("/uploads/")) {
    normalizedInput = normalizedInput.slice("/uploads/".length);
  }

  // 解析候选路径：绝对路径必须位于白名单目录内，相对路径仅允许相对于白名单目录
  const candidatePath = path.isAbsolute(normalizedInput)
    ? path.resolve(normalizedInput)
    : path.resolve(realBaseDir, normalizedInput);

  // 先做词法边界预检，避免探测目录外文件是否存在
  if (!candidatePath.startsWith(realBasePrefix)) {
    throw new Error(
      `安全拦截：拒绝访问图片白名单目录之外的路径 (${inputPath})`
    );
  }

  if (!fs.existsSync(candidatePath)) {
    throw new Error(`找不到本地图片文件: ${inputPath}`);
  }

  // 通过 realpath 解析符号链接并二次校验边界，阻止软链逃逸
  const realTargetPath = fs.realpathSync(candidatePath);
  if (!realTargetPath.startsWith(realBasePrefix)) {
    throw new Error(
      `安全拦截：目标文件真实路径越出图片白名单目录 (${inputPath})`
    );
  }

  const stat = fs.statSync(realTargetPath);
  if (!stat.isFile()) {
    throw new Error(`目标路径不是普通文件: ${inputPath}`);
  }
  if (stat.size > MAX_IMAGE_SIZE_BYTES) {
    throw new Error(
      `本地图片体积超限 (${stat.size} 字节，最大允许 ${MAX_IMAGE_SIZE_BYTES} 字节)`
    );
  }

  return realTargetPath;
}

/**
 * 安全下载远端图片：校验每次跳转的 SSRF 风险、限制 10MB 体积与 30s 超时、并校验图片魔数。
 * @param urlStr 初始图片 URL
 * @param dnsLookup 可选 DNS 解析函数
 * @returns 校验通过的图片二进制与元数据
 */
export async function downloadSafeRemoteImage(
  urlStr: string,
  dnsLookup: DnsLookupFn = defaultDnsLookup
): Promise<LoadedSafeImage> {
  let currentUrl = urlStr;

  for (let redirectCount = 0; redirectCount <= MAX_IMAGE_REDIRECTS; redirectCount++) {
    await validateRemoteImageUrl(currentUrl, dnsLookup);

    const response = await axios.get<ArrayBuffer>(currentUrl, {
      responseType: "arraybuffer",
      timeout: IMAGE_FETCH_TIMEOUT_MS,
      maxContentLength: MAX_IMAGE_SIZE_BYTES,
      maxBodyLength: MAX_IMAGE_SIZE_BYTES,
      maxRedirects: 0,
      validateStatus: (status) => status >= 200 && status < 400,
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
      },
    });

    // 手动处理 HTTP 重定向，确保每一跳目标均重新通过 SSRF 校验
    if (
      response.status >= 300 &&
      response.status < 400 &&
      response.headers.location
    ) {
      if (redirectCount >= MAX_IMAGE_REDIRECTS) {
        throw new Error(`远端图片重定向次数过多（超过 ${MAX_IMAGE_REDIRECTS} 次）`);
      }
      currentUrl = new URL(String(response.headers.location), currentUrl).toString();
      continue;
    }

    const buffer = Buffer.from(response.data);
    if (buffer.length > MAX_IMAGE_SIZE_BYTES) {
      throw new Error(
        `远端图片体积超限 (${buffer.length} 字节，最大允许 ${MAX_IMAGE_SIZE_BYTES} 字节)`
      );
    }

    const detected = detectImageType(buffer);
    if (!detected) {
      throw new Error("远端返回内容不是受支持的图片格式（仅允许 JPEG/PNG/GIF/WebP）");
    }

    return {
      buffer,
      mime: detected.mime,
      ext: detected.ext,
      filename: `image_${Date.now()}.${detected.ext}`,
    };
  }

  throw new Error("远端图片下载失败：重定向处理异常");
}

/**
 * 统一安全加载图片内容（支持 Base64 Data URI、纯 Base64、公网 HTTP/HTTPS URL、白名单本地目录文件）。
 * 所有来源均强制执行 10MB 体积限制与 JPEG/PNG/GIF/WebP 文件头魔数校验。
 * @param source 图片来源字符串
 * @param options 安全加载可选配置
 * @returns 图片 Buffer 与类型元数据
 */
export async function loadSafeImage(
  source: string,
  options: LoadSafeImageOptions = {}
): Promise<LoadedSafeImage> {
  const trimmed = source?.trim();
  if (!trimmed) {
    throw new Error("图片来源不能为空");
  }

  // 1. Base64 Data URI
  if (trimmed.startsWith("data:")) {
    const match = trimmed.match(/^data:image\/[a-zA-Z0-9.+-]+;base64,([A-Za-z0-9+/=\s]+)$/);
    if (!match) {
      throw new Error("无效的 Base64 图片数据格式");
    }
    const base64Body = match[1].replace(/\s+/g, "");
    const estimatedBytes = Math.floor((base64Body.length * 3) / 4);
    if (estimatedBytes > MAX_IMAGE_SIZE_BYTES) {
      throw new Error(`Base64 图片体积超过 10MB 上限`);
    }
    const buffer = Buffer.from(base64Body, "base64");
    if (buffer.length > MAX_IMAGE_SIZE_BYTES) {
      throw new Error(`Base64 图片体积超过 10MB 上限`);
    }
    const detected = detectImageType(buffer);
    if (!detected) {
      throw new Error("Base64 数据不是合法的 JPEG/PNG/GIF/WebP 图片");
    }
    return {
      buffer,
      mime: detected.mime,
      ext: detected.ext,
      filename: `base64_${Date.now()}.${detected.ext}`,
    };
  }

  // 2. 纯 Base64 图片魔数前缀（PNG / JPEG / GIF / WebP）
  if (
    trimmed.startsWith("iVBORw") ||
    trimmed.startsWith("/9j/") ||
    trimmed.startsWith("R0lGOD") ||
    trimmed.startsWith("UklGR")
  ) {
    const cleanBase64 = trimmed.replace(/\s+/g, "");
    const estimatedBytes = Math.floor((cleanBase64.length * 3) / 4);
    if (estimatedBytes > MAX_IMAGE_SIZE_BYTES) {
      throw new Error(`纯 Base64 图片体积超过 10MB 上限`);
    }
    const buffer = Buffer.from(cleanBase64, "base64");
    if (buffer.length > MAX_IMAGE_SIZE_BYTES) {
      throw new Error(`纯 Base64 图片体积超过 10MB 上限`);
    }
    const detected = detectImageType(buffer);
    if (!detected) {
      throw new Error("纯 Base64 数据不是合法的 JPEG/PNG/GIF/WebP 图片");
    }
    return {
      buffer,
      mime: detected.mime,
      ext: detected.ext,
      filename: `raw_base64_${Date.now()}.${detected.ext}`,
    };
  }

  // 3. 远端 HTTP / HTTPS 图片（带 SSRF 防护）
  if (/^https?:\/\//i.test(trimmed)) {
    return downloadSafeRemoteImage(trimmed, options.dnsLookup);
  }

  // 显式拒绝 file://、ftp://、gopher:// 等非 HTTP 协议
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)) {
    throw new Error(`不允许的图片 URL 协议: ${trimmed.split("://")[0]}`);
  }

  // 4. 白名单目录本地文件
  if (options.allowLocal === false) {
    throw new Error(`当前场景不允许读取本地文件路径: ${trimmed}`);
  }

  const safePath = resolveSafeLocalImagePath(trimmed, options.baseDir);
  const buffer = await fs.promises.readFile(safePath);
  if (buffer.length > MAX_IMAGE_SIZE_BYTES) {
    throw new Error(`本地图片体积超过 10MB 上限`);
  }

  const detected = detectImageType(buffer);
  if (!detected) {
    throw new Error(`本地文件内容不是合法的 JPEG/PNG/GIF/WebP 图片: ${path.basename(safePath)}`);
  }

  return {
    buffer,
    mime: detected.mime,
    ext: detected.ext,
    filename: path.basename(safePath),
  };
}

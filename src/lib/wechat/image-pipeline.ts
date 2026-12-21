/**
 * 文件职责：Web 与 MCP 共用的微信图片转链与封面素材上传管线，
 * 提供有界并发调度器（默认并发度 4）、单次批量 findMany 预查消除 N+1 数据库查询，
 * 以及 contentHash + urlHash 双索引持久化缓存能力。
 */
import crypto from "crypto";
import { prisma } from "../prisma";
import { loadSafeImage } from "../safe-image";

/** 正文多图转链默认有界并发度（平衡转链耗时与微信接口频率控制） */
export const DEFAULT_IMAGE_TRANSFER_CONCURRENCY = 4;

/**
 * 微信正文图片上传回调接口（由 WechatClient 或 WeChatService 注入）。
 */
export type ContentImageUploaderFn = (
  buffer: Buffer,
  filename: string
) => Promise<string>;

/**
 * 微信封面永久素材上传回调接口。
 */
export type ThumbMaterialUploaderFn = (
  buffer: Buffer,
  filename: string
) => Promise<{ mediaId: string; url: string }>;

/**
 * 批量转链结果中的单张失败详情。
 */
export interface FailedImageTransfer {
  /** 原始图片地址或路径 */
  src: string;
  /** 失败原因说明 */
  reason: string;
}

/**
 * 批量正文图片转链执行结果。
 */
export interface BatchContentImageTransferResult {
  /** 成功映射表：原始图片地址 -> 微信 CDN 图片 URL */
  urlMap: Map<string, string>;
  /** 转链失败的图片详情列表 */
  failed: FailedImageTransfer[];
}

/**
 * 批量图片转链依赖注入接口（默认对接 Prisma 与 loadSafeImage，便于单元测试 mock）。
 */
export interface ImagePipelineDeps {
  /** 批量按哈希集合查询已缓存素材记录 */
  findAssetsByHashes?: (
    accountId: string,
    hashes: string[],
    assetType: "uploadimg" | "thumb"
  ) => Promise<
    Array<{
      originUrlHash: string;
      wechatUrl: string;
      wechatMediaId: string | null;
    }>
  >;
  /** 写入单条素材哈希映射（支持 upsert） */
  upsertAsset?: (record: {
    accountId: string;
    originUrlHash: string;
    originUrl: string;
    wechatUrl: string;
    wechatMediaId?: string | null;
    assetType: "uploadimg" | "thumb";
  }) => Promise<void>;
  /** 安全加载图片二进制内容 */
  loadImage?: (source: string) => Promise<{ buffer: Buffer; filename: string }>;
}

/**
 * 计算 SHA-256 十六进制哈希，用于统一去重键。
 * @param input 原始 URL 或图片二进制数据
 * @returns SHA-256 十六进制字符串
 */
export function computeSha256(input: string | Buffer): string {
  return crypto.createHash("sha256").update(input).digest("hex");
}

/**
 * 计算旧版 MD5 十六进制哈希（兼容查询历史已入库记录）。
 * @param input 原始字符串
 * @returns MD5 十六进制字符串
 */
export function computeLegacyMd5(input: string): string {
  return crypto.createHash("md5").update(input).digest("hex");
}

/**
 * 有界并发任务执行器：保证同一时刻最多执行 `limit` 个异步任务，并按原输入顺序返回结果。
 * @param items 待处理的任务输入数组
 * @param limit 最大并发度（最小为 1）
 * @param worker 单个元素的异步处理函数
 * @returns 与输入数组等长且顺序一致的结果数组
 */
export async function runWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  if (items.length === 0) {
    return [];
  }

  const maxConcurrency = Math.max(1, Math.min(limit, items.length));
  const results = new Array<R>(items.length);
  let cursor = 0;

  async function consume(): Promise<void> {
    while (true) {
      const currentIndex = cursor;
      cursor++;
      if (currentIndex >= items.length) {
        return;
      }
      results[currentIndex] = await worker(items[currentIndex], currentIndex);
    }
  }

  const workers = Array.from({ length: maxConcurrency }, () => consume());
  await Promise.all(workers);
  return results;
}

/**
 * 默认 Prisma 批量查询实现：单次 SQL `WHERE originUrlHash IN (...)` 消除循环内 N+1 查询。
 * @param accountId 账号数据库 ID
 * @param hashes 候选哈希数组
 * @param assetType 素材类型（uploadimg | thumb）
 * @returns 命中的素材缓存记录数组
 */
async function defaultFindAssetsByHashes(
  accountId: string,
  hashes: string[],
  assetType: "uploadimg" | "thumb"
) {
  if (hashes.length === 0) {
    return [];
  }
  return prisma.wechatImageAsset.findMany({
    where: {
      accountId,
      assetType,
      originUrlHash: { in: hashes },
    },
    select: {
      originUrlHash: true,
      wechatUrl: true,
      wechatMediaId: true,
    },
  });
}

/**
 * 默认 Prisma 素材映射写入实现。
 * @param record 待写入的素材记录
 */
async function defaultUpsertAsset(record: {
  accountId: string;
  originUrlHash: string;
  originUrl: string;
  wechatUrl: string;
  wechatMediaId?: string | null;
  assetType: "uploadimg" | "thumb";
}) {
  await prisma.wechatImageAsset.upsert({
    where: {
      accountId_originUrlHash_assetType: {
        accountId: record.accountId,
        originUrlHash: record.originUrlHash,
        assetType: record.assetType,
      },
    },
    update: {
      wechatUrl: record.wechatUrl,
      ...(record.wechatMediaId !== undefined
        ? { wechatMediaId: record.wechatMediaId }
        : {}),
    },
    create: {
      accountId: record.accountId,
      originUrlHash: record.originUrlHash,
      originUrl: record.originUrl.slice(0, 500),
      wechatUrl: record.wechatUrl,
      wechatMediaId: record.wechatMediaId ?? null,
      assetType: record.assetType,
    },
  });
}

/**
 * 批量转链多张正文图片：先通过一次批量 findMany 预查全部 urlHash 消除 N+1，
 * 再以有界并发（默认 4）安全加载并上传未命中缓存的图片，同时双写 contentHash 与 urlHash 映射。
 * @param accountId 账号数据库主键 ID
 * @param rawSources 原始图片地址列表（可含重复项与 mmbiz.qpic.cn）
 * @param uploadContentImage 单张图片上传微信 CDN 的回调
 * @param options 并发度与依赖注入配置
 * @returns 成功映射表与失败列表
 */
export async function transferContentImagesBatch(
  accountId: string,
  rawSources: string[],
  uploadContentImage: ContentImageUploaderFn,
  options: {
    /** 最大并发上传数，默认 4 */
    concurrency?: number;
    /** 依赖注入（单元测试使用） */
    deps?: ImagePipelineDeps;
  } = {}
): Promise<BatchContentImageTransferResult> {
  const concurrency = options.concurrency ?? DEFAULT_IMAGE_TRANSFER_CONCURRENCY;
  const findAssetsByHashes = options.deps?.findAssetsByHashes ?? defaultFindAssetsByHashes;
  const upsertAsset = options.deps?.upsertAsset ?? defaultUpsertAsset;
  const loadImage = options.deps?.loadImage ?? ((src: string) => loadSafeImage(src));

  // 1. 去重并跳过已经是微信 CDN 的图片
  const uniqueSources: string[] = [];
  const seen = new Set<string>();
  const urlMap = new Map<string, string>();
  const failed: FailedImageTransfer[] = [];

  for (const src of rawSources) {
    if (!src || seen.has(src)) continue;
    seen.add(src);
    if (src.includes("mmbiz.qpic.cn")) {
      urlMap.set(src, src);
      continue;
    }
    uniqueSources.push(src);
  }

  if (uniqueSources.length === 0) {
    return { urlMap, failed };
  }

  // 2. 一次性批量查库（覆盖 SHA-256 与历史 MD5 哈希），彻底消除 N+1 查询
  const sourceHashes = new Map<string, { sha: string; md5: string }>();
  const allUrlHashes: string[] = [];
  for (const src of uniqueSources) {
    const sha = computeSha256(src);
    const md5 = computeLegacyMd5(src);
    sourceHashes.set(src, { sha, md5 });
    allUrlHashes.push(sha, md5);
  }

  const preloadedAssets = await findAssetsByHashes(accountId, allUrlHashes, "uploadimg");
  const hashToUrl = new Map<string, string>();
  for (const asset of preloadedAssets) {
    hashToUrl.set(asset.originUrlHash, asset.wechatUrl);
  }

  const uncachedSources: string[] = [];
  for (const src of uniqueSources) {
    const hashes = sourceHashes.get(src)!;
    const hit = hashToUrl.get(hashes.sha) || hashToUrl.get(hashes.md5);
    if (hit) {
      urlMap.set(src, hit);
    } else {
      uncachedSources.push(src);
    }
  }

  // 3. 对未命中缓存的图片按有界并发执行安全加载、内容哈希查重与微信上传
  await runWithConcurrency(uncachedSources, concurrency, async (src) => {
    try {
      const { buffer, filename } = await loadImage(src);
      const urlHash = sourceHashes.get(src)!.sha;
      const contentHash = computeSha256(buffer);

      // 二次按内容哈希查重，避免不同外链指向同一图片内容时重复上传
      const byContent = await findAssetsByHashes(accountId, [contentHash], "uploadimg");
      if (byContent.length > 0) {
        const reusedUrl = byContent[0].wechatUrl;
        if (urlHash !== contentHash) {
          await upsertAsset({
            accountId,
            originUrlHash: urlHash,
            originUrl: src,
            wechatUrl: reusedUrl,
            assetType: "uploadimg",
          });
        }
        urlMap.set(src, reusedUrl);
        return;
      }

      const wechatUrl = await uploadContentImage(buffer, filename);
      const hashesToWrite =
        urlHash === contentHash ? [contentHash] : [contentHash, urlHash];

      for (const hash of hashesToWrite) {
        await upsertAsset({
          accountId,
          originUrlHash: hash,
          originUrl: src,
          wechatUrl,
          assetType: "uploadimg",
        });
      }

      urlMap.set(src, wechatUrl);
    } catch (err: any) {
      const reason = err?.message || String(err);
      failed.push({ src, reason });
    }
  });

  return { urlMap, failed };
}

/**
 * 上传并缓存单张封面/贴图永久素材（支持已有 media_id 直接复用与 urlHash/contentHash 双索引）。
 * @param accountId 账号数据库主键 ID
 * @param imageSource 封面图来源（URL / Base64 / 白名单本地路径 / 已有 media_id）
 * @param uploadThumbMaterial 调用微信上传永久素材的回调
 * @param deps 可选依赖注入
 * @returns 微信永久素材 media_id
 */
export async function uploadAndCacheThumbAsset(
  accountId: string,
  imageSource: string,
  uploadThumbMaterial: ThumbMaterialUploaderFn,
  deps: ImagePipelineDeps = {}
): Promise<string> {
  // 已是微信永久素材 media_id 时直接复用
  if (
    /^[a-zA-Z0-9_-]{20,80}$/.test(imageSource) &&
    !/\.(jpe?g|png|gif|webp)$/i.test(imageSource)
  ) {
    return imageSource;
  }

  const findAssetsByHashes = deps.findAssetsByHashes ?? defaultFindAssetsByHashes;
  const upsertAsset = deps.upsertAsset ?? defaultUpsertAsset;
  const loadImage = deps.loadImage ?? ((src: string) => loadSafeImage(src));

  const urlHash = computeSha256(imageSource);
  const oldMd5 = computeLegacyMd5(imageSource);

  const byUrl = await findAssetsByHashes(accountId, [urlHash, oldMd5], "thumb");
  const hitByUrl = byUrl.find((item) => item.wechatMediaId);
  if (hitByUrl?.wechatMediaId) {
    return hitByUrl.wechatMediaId;
  }

  const { buffer, filename } = await loadImage(imageSource);
  const contentHash = computeSha256(buffer);

  const byContent = await findAssetsByHashes(accountId, [contentHash], "thumb");
  const hitByContent = byContent.find((item) => item.wechatMediaId);
  if (hitByContent?.wechatMediaId) {
    if (urlHash !== contentHash) {
      await upsertAsset({
        accountId,
        originUrlHash: urlHash,
        originUrl: imageSource,
        wechatUrl: hitByContent.wechatUrl,
        wechatMediaId: hitByContent.wechatMediaId,
        assetType: "thumb",
      });
    }
    return hitByContent.wechatMediaId;
  }

  const uploadRes = await uploadThumbMaterial(buffer, filename);
  const hashesToWrite = urlHash === contentHash ? [contentHash] : [contentHash, urlHash];

  for (const hash of hashesToWrite) {
    await upsertAsset({
      accountId,
      originUrlHash: hash,
      originUrl: imageSource,
      wechatUrl: uploadRes.url,
      wechatMediaId: uploadRes.mediaId,
      assetType: "thumb",
    });
  }

  return uploadRes.mediaId;
}

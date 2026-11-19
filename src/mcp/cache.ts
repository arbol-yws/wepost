import fs from "fs";
import path from "path";
import crypto from "crypto";

export interface CoverCacheEntry {
  thumbMediaId: string;
  uploadedAt: number;
}

export interface ContentImageCacheEntry {
  wechatUrl: string;
  uploadedAt: number;
}

export interface ImageCacheStore {
  covers: Record<string, CoverCacheEntry>; // key: `${appid}:${hash}`
  contentImages: Record<string, ContentImageCacheEntry>; // key: `${appid}:${hash}`
}

const CACHE_FILE_PATH = path.resolve(process.cwd(), "data/mcp_image_cache.json");
const COVER_VALIDITY_MS = 2.5 * 24 * 60 * 60 * 1000; // 2.5 天 (微信临时素材有效期3天)

export class ImageCache {
  private static instance: ImageCache;
  private store: ImageCacheStore;
  private saveTimeout: NodeJS.Timeout | null = null;

  private constructor() {
    this.store = this.loadStore();
  }

  public static getInstance(): ImageCache {
    if (!ImageCache.instance) {
      ImageCache.instance = new ImageCache();
    }
    return ImageCache.instance;
  }

  private loadStore(): ImageCacheStore {
    try {
      if (fs.existsSync(CACHE_FILE_PATH)) {
        const raw = fs.readFileSync(CACHE_FILE_PATH, "utf-8");
        return JSON.parse(raw);
      }
    } catch (e: any) {
      console.warn(`[ImageCache] 读取缓存失败: ${e.message}`);
    }
    return { covers: {}, contentImages: {} };
  }

  private scheduleSave() {
    if (this.saveTimeout) return;
    this.saveTimeout = setTimeout(() => {
      try {
        const dir = path.dirname(CACHE_FILE_PATH);
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(CACHE_FILE_PATH, JSON.stringify(this.store, null, 2), "utf-8");
      } catch (err: any) {
        console.error(`[ImageCache] 保存缓存失败: ${err.message}`);
      } finally {
        this.saveTimeout = null;
      }
    }, 500);
  }

  public static computeHash(data: Buffer | string): string {
    return crypto.createHash("sha256").update(data).digest("hex");
  }

  /**
   * 封面图缓存查找（检查 2.5 天有效期）
   */
  public getCover(appid: string, imageHash: string): string | null {
    const key = `${appid}:${imageHash}`;
    const entry = this.store.covers[key];
    if (!entry) return null;

    const now = Date.now();
    if (now - entry.uploadedAt < COVER_VALIDITY_MS) {
      return entry.thumbMediaId;
    }

    // 过期删除
    delete this.store.covers[key];
    this.scheduleSave();
    return null;
  }

  /**
   * 记录封面图缓存
   */
  public setCover(appid: string, imageHash: string, thumbMediaId: string) {
    const key = `${appid}:${imageHash}`;
    this.store.covers[key] = {
      thumbMediaId,
      uploadedAt: Date.now(),
    };
    this.scheduleSave();
  }

  /**
   * 正文图片缓存查找（微信 CDN 永久有效）
   */
  public getContentImage(appid: string, imageHashOrUrl: string): string | null {
    const key = `${appid}:${imageHashOrUrl}`;
    const entry = this.store.contentImages[key];
    return entry ? entry.wechatUrl : null;
  }

  /**
   * 记录正文图片缓存
   */
  public setContentImage(appid: string, imageHashOrUrl: string, wechatUrl: string) {
    const key = `${appid}:${imageHashOrUrl}`;
    this.store.contentImages[key] = {
      wechatUrl,
      uploadedAt: Date.now(),
    };
    this.scheduleSave();
  }
}

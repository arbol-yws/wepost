/**
 * 文件职责：提供安全的分页查询参数解析工具，防止 NaN、负数或超大分页值导致 Prisma 查询异常。
 */

/**
 * 合法化后的分页查询参数结构。
 */
export interface ParsedPaginationParams {
  /** 当前页码（从 1 开始） */
  page: number;
  /** 每页条数（范围 1 ~ maxPageSize） */
  pageSize: number;
  /** 数据库偏移量 skip = (page - 1) * pageSize */
  skip: number;
}

/**
 * 解析并校验 HTTP 查询参数中的 page 与 pageSize。
 * 遇到空值、非数字字符串（NaN）或越界数值时自动回退至安全边界值。
 * @param rawPage 原始 page 查询字符串
 * @param rawPageSize 原始 pageSize 查询字符串
 * @param defaultPageSize 默认每页条数（默认 6）
 * @param maxPageSize 允许的最大每页条数（默认 100）
 * @returns 安全合法的分页参数对象
 */
export function parsePaginationParams(
  rawPage?: string | null,
  rawPageSize?: string | null,
  defaultPageSize = 6,
  maxPageSize = 100
): ParsedPaginationParams {
  const parsedPage = rawPage ? Number.parseInt(rawPage, 10) : 1;
  const page = Number.isFinite(parsedPage) && parsedPage >= 1 ? parsedPage : 1;

  const parsedPageSize = rawPageSize ? Number.parseInt(rawPageSize, 10) : defaultPageSize;
  const safeDefault = Math.max(1, Math.min(maxPageSize, defaultPageSize));
  const pageSize =
    Number.isFinite(parsedPageSize) && parsedPageSize >= 1
      ? Math.min(maxPageSize, parsedPageSize)
      : safeDefault;

  return {
    page,
    pageSize,
    skip: (page - 1) * pageSize,
  };
}

export interface PrecacheEntry {
  url: string;
  revision: string | null;
}

export interface DistAuditOptions {
  expectedBase?: string;
}

export interface DistAuditResult {
  totalEntries: number;
  mainJsFile: string;
  mainJsBytes: number;
  mainCssFile: string;
  woff2Count: number;
  manifestStartUrl: string;
  manifestScope: string;
}

export function extractPrecacheEntries(swContent: string): PrecacheEntry[];

export function auditDistDirectory(
  distDir: string,
  options?: DistAuditOptions,
): DistAuditResult;

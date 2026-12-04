export interface SeoContentBuild {
  stylesheet: string;
  homeFallback: string;
  urls: string[];
  articles: Array<{slug: string; title: string}>;
}
export function generateSeoContent(): Promise<SeoContentBuild>;
export function homeFallback(): string;

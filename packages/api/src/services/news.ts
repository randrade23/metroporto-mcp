/**
 * The daily "new notice" alarm. The operator announces special service (holiday hours, strikes, closures) only as
 * news, which the GTFS feed does not include. This lists the news the site links from its home page and news index,
 * and flags those nobody has reviewed that seem to be about service. It changes no answer: a person reads the item.
 *
 * The operator's text is untrusted: it is only matched against keywords and quoted as a title.
 */
import { UpstreamError } from "../lib/errors.js";
import { anchors } from "./feed/discovery.js";
import { safeGet } from "./feed/http.js";
import { NOTICES } from "./notices-data.js";
import { plainText } from "./status.js";

const SITE = "https://www.metrodoporto.pt";
/** Where news is listed: the home page and the first page of the news index ("Comunicar"). */
export const NEWS_PAGES = [`${SITE}/`, `${SITE}/pages/862`];
export const newsUrl = (id: number) => `${SITE}/pages/630?news_id=${id}`;
/** More unreviewed items than this in one run are flagged without being read. */
const MAX_ARTICLES = 20;

/** News ids that a published notice was written from: nobody needs to list those a second time. */
export const noticedIds = (notices: readonly { sourceUrl: string }[] = NOTICES) =>
  notices.flatMap((n) => {
    const id = /[?&]news_id=(\d+)/.exec(n.sourceUrl)?.[1];
    return id ? [Number(id)] : [];
  });

/** Matched against lower-case text without accents. Broad on purpose: a false alarm costs one look. */
const SERVICE = [
  /\bhorarios?\b/,
  /\bencerra/,
  /\bfech(a|o|ad|ara)/,
  /\bmais cedo\b/,
  /\binterrup|\binterromp/,
  /\bsuspens|\bsuspend/,
  /\bcondicionament/,
  /\bperturba/,
  /\bgreve|\bparalisac/,
  /\bnatal\b|\bconsoada\b/,
  /\bano novo\b|\bpassagem de ano\b|\bfim de ano\b|\breveillon\b/,
  /(?<!hospital )\bsao joao\b/,
  /\breforc/,
  /\b(servico|operacao) (especial|extra|continu|noturn)/,
  /\btoda a noite\b/,
  /\bcirculac/,
];

export const concernsService = (text: string) => {
  const t = text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ");
  return SERVICE.some((k) => k.test(t));
};

/** News items linked from a list page: id -> the text of the link (title and summary; empty for an image). */
export function listedNews(html: string): Map<number, string> {
  const out = new Map<number, string>();
  for (const [attrs, inner] of anchors(html, 8000)) {
    const id = /\bhref\s*=\s*["'][^"']*[?&]news_id=(\d{1,9})\b/i.exec(attrs)?.[1];
    if (!id) continue;
    const text = plainText(inner, 2000);
    if (text.length >= (out.get(Number(id))?.length ?? 0)) out.set(Number(id), text);
  }
  return out;
}

/** An article page's title and text; null if it is not laid out as expected. */
export function readArticle(html: string): { title: string; text: string } | null {
  const start = html.indexOf('data-content_type="NewsDetail"');
  if (start < 0) return null;
  const end = html.indexOf('data-content_type="VerticalMenu"', start);
  const body = html.slice(html.indexOf(">", start) + 1, Math.min(end < 0 ? html.length : html.lastIndexOf("<", end), start + 100_000));
  const title = plainText(body.split(/<h3\b[^<>]*>/i)[1]?.split(/<\/h3/i)[0] ?? "", 200);
  return title ? { title, text: plainText(body, 20_000) } : null;
}

export interface NewsCheckOptions {
  /** Ids a person has read and that need no notice. Those with a notice count as reviewed by themselves. */
  reviewed: Iterable<number>;
  fetchImpl?: typeof fetch;
  pages?: string[];
  notices?: readonly { sourceUrl: string }[];
}

export interface NewsCheckResult {
  ok: boolean;
  /** One line. */
  reason: string;
  /** Markdown for the job summary. */
  summary: string;
  flagged: { id: number; title: string; url: string }[];
}

export async function checkNews(o: NewsCheckOptions): Promise<NewsCheckResult> {
  const fetchImpl = o.fetchImpl ?? ((input, init) => fetch(input, init));
  const read = async (url: string) => {
    const res = await safeGet(url, { fetchImpl, domains: ["metrodoporto.pt"], maxBytes: 2 * 1024 * 1024, timeoutMs: 20_000 });
    if (res.notModified) throw new UpstreamError("Unexpected answer.");
    return new TextDecoder().decode(res.body);
  };
  // Anything not understood is a problem to report: silence must mean "looked, and found nothing".
  const problems: string[] = [];
  const listed = new Map<number, string>();
  for (const page of o.pages ?? NEWS_PAGES) {
    try {
      const items = listedNews(await read(page));
      if (!items.size) problems.push(`no news items found on ${page}`);
      for (const [id, text] of items) if (text.length >= (listed.get(id)?.length ?? 0)) listed.set(id, text);
    } catch (e) {
      problems.push(`${page} could not be read (${e instanceof UpstreamError ? e.message : "no answer in time"})`);
    }
  }

  const reviewed = new Set([...o.reviewed, ...noticedIds(o.notices)]);
  const unreviewed = [...listed.keys()].filter((id) => !reviewed.has(id)).sort((a, b) => b - a);
  const flagged: NewsCheckResult["flagged"] = [];
  const unflagged: string[] = [];
  for (const [i, id] of unreviewed.entries()) {
    const url = newsUrl(id);
    const fromList = listed.get(id)!;
    let article: { title: string; text: string } | null = null;
    if (i < MAX_ARTICLES) {
      article = await read(url)
        .then(readArticle)
        .catch(() => null);
    }
    const title = article?.title ?? (plainText(fromList, 120) || "(no title)");
    if (!article) problems.push(`${url} could not be read`);
    if (concernsService(`${fromList} ${article?.text ?? ""}`)) flagged.push({ id, title, url });
    else unflagged.push(`- ${title}: ${url}`);
  }

  const said = [
    ...flagged.map((f) => `unreviewed notice about service: "${f.title}" ${f.url}`),
    ...problems,
  ];
  const ok = !said.length;
  const reason = ok ? `OK: ${listed.size} news items listed, none unreviewed about service.` : `FAIL: ${said.join("; ")}`;
  const summary = [
    "## News check",
    "",
    ok ? reason : "FAIL",
    "",
    ...flagged.map((f) => `- **Unreviewed, about service:** "${f.title}": ${f.url}`),
    ...problems.map((p) => `- **Problem:** ${p}`),
    ...(unflagged.length ? ["", "Unreviewed, not about service:", ...unflagged] : []),
    ...(flagged.length ? ["", "Read the item. If it changes service, add a notice to `packages/api/src/services/notices-data.ts` with its link as `sourceUrl`; if not, add its id to `scripts/reviewed-news.json`."] : []),
  ];
  return { ok, reason, summary: `${summary.join("\n")}\n`, flagged };
}

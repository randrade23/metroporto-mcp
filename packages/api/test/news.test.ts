import { describe, expect, it } from "vitest";
import { checkNews, concernsService, listedNews, NEWS_PAGES, newsUrl, noticedIds, readArticle } from "../src/services/news.js";
import { fakeSources } from "./helpers.js";

/** Trimmed from the operator's markup; the texts are made up. */
const list = (...items: [id: number, title: string][]) =>
  `<div class="widget news_list" data-content_type="NewsList"><ul>${items
    .map(
      ([id, title]) =>
        `<li><div><a href="/pages/863?news_id=${id}"><div class="image"><img alt="" src="x.jpg" /></div><div class="title"><h4>${title}</h4></div></a></div></li>`,
    )
    .join("")}</ul></div>`;
const article = (title: string, body: string) =>
  `<nav>Horários e Frequências</nav><div id="news_detail_49" data-content_type="NewsDetail"><h3>${title}</h3><p>${body}</p></div></div><div id="v" data-content_type="VerticalMenu">Greve</div>`;

const [HOME, INDEX] = NEWS_PAGES as [string, string];
const sources = (items: [number, string, string][]) =>
  fakeSources({
    [HOME]: `<a href="/pages/630?news_id=${items[0]![0]}"><img src="banner.jpg"></a>`,
    [INDEX]: list(...items.map(([id, title]): [number, string] => [id, title])),
    ...Object.fromEntries(items.map(([id, title, body]) => [newsUrl(id), article(title, body)])),
  });
const items: [number, string, string][] = [
  [901, "Menos movimento no Natal", "Encerra &agrave;s 21h00."],
  [902, "Passagem de ano", "O metro circula toda a noite."],
  [903, "Concurso ganho", "Uma empresa venceu o concurso."],
];

describe("news check", () => {
  it("fails on an unreviewed item about service, with its title and link", async () => {
    const r = await checkNews({ reviewed: [901], fetchImpl: sources(items).fetch });
    expect(r.ok).toBe(false);
    expect(r.flagged).toEqual([{ id: 902, title: "Passagem de ano", url: "https://www.metrodoporto.pt/pages/630?news_id=902" }]);
    expect(r.reason).toBe('FAIL: unreviewed notice about service: "Passagem de ano" https://www.metrodoporto.pt/pages/630?news_id=902');
    expect(r.summary).toContain("Concurso ganho");
  });

  it("passes once reviewed, without reading reviewed articles", async () => {
    const f = sources(items);
    const r = await checkNews({ reviewed: [901, 902], fetchImpl: f.fetch });
    expect(r).toMatchObject({ ok: true, reason: "OK: 3 news items listed, none unreviewed about service." });
    expect(f.requests.map((q) => q.url)).toEqual([HOME, INDEX, newsUrl(903)]);
  });

  it("counts an item with a published notice as reviewed", async () => {
    expect(noticedIds()).toContain(665);
    const r = await checkNews({ reviewed: [901], notices: [{ sourceUrl: newsUrl(902) }], fetchImpl: sources(items).fetch });
    expect(r.ok).toBe(true);
  });

  it("reports a page that cannot be read or understood", async () => {
    const f = sources(items);
    f.routes[INDEX] = "<html>redesigned</html>";
    f.routes[HOME] = 500;
    const r = await checkNews({ reviewed: [], fetchImpl: f.fetch });
    expect(r.ok).toBe(false);
    expect(r.reason).toContain(`no news items found on ${INDEX}`);
    expect(r.reason).toContain(`${HOME} could not be read (A data source answered 500.)`);
    const g = sources(items);
    g.routes[newsUrl(903)] = "<html>no article</html>";
    expect((await checkNews({ reviewed: [901, 902], fetchImpl: g.fetch })).reason).toContain(`${newsUrl(903)} could not be read`);
  });

  it("matches Portuguese keywords whatever the accents, but not the hospital's name", () => {
    for (const s of ["Novos HORÁRIOS", "estação encerrada", "Greve dos maquinistas", "noite de São João", "Metro reforça a operação", "circulação interrompida", "Ano Novo", "serviço especial"]) {
      expect(concernsService(s), s).toBe(true);
    }
    for (const s of ["Obras junto ao Hospital São João", "Concurso público", "Nova exposição na estação"]) expect(concernsService(s), s).toBe(false);
  });

  it("reads only the article, not the menus around it", () => {
    expect(readArticle(article("Exposição", "Arte."))).toEqual({ title: "Exposição", text: "Exposição Arte." });
    expect(readArticle("<h3>x</h3>")).toBeNull();
    expect([...listedNews(list([1, "a"], [2, "b"]))]).toEqual([[1, "a"], [2, "b"]]);
  });
});

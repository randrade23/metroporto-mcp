/**
 * What riders must know and the timetable feed does not: special service days, strikes, closures. Reviewed by hand;
 * see the wiki, "Data sources" ("Service notices"), for how to add one. `text` (Portuguese) and `textEn`
 * (the same in English, at most 500 characters) are both required, in our own words, never copied.
 */
import type { Notice } from "./notices.js";

export const NOTICES: readonly Notice[] = [
  {
    id: "natal-2026",
    sourceUrl: "https://www.metrodoporto.pt/pages/630?news_id=665",
    publishedAt: "2026-12-21",
    text:
      "Natal 2026: a 24 de dezembro o Metro do Porto fecha mais cedo, ficando encerrado às 21h00, com as últimas viagens a saírem dos términos entre as 20h00 e as 20h25. " +
      "A 25 de dezembro o serviço só começa por volta das 09h00 (primeiras partidas às 08h36 da Póvoa de Varzim e às 09h10 do Aeroporto) e segue o horário de feriado. " +
      "As horas listadas vêm do horário de feriado e podem não coincidir com as primeiras partidas anunciadas.",
    textEn:
      "Christmas 2026: on 24 December Metro do Porto closes early. It is shut from 21:00, and the last trains leave the ends of the lines between 20:00 and 20:25. " +
      "On 25 December service only starts at about 09:00 (first departures at 08:36 from Póvoa de Varzim and 09:10 from Aeroporto) and follows the public holiday timetable. " +
      "The times listed come from the holiday timetable and may not match the first departures announced.",
    rules: [
      { serviceDate: "2026-12-24", lastStart: "20:25", uncertain: { startFrom: "20:00", callsAfter: "21:00" } },
      // 5782 is Aeroporto.
      { serviceDate: "2026-12-25", firstStart: "08:36", stations: { "5782": { firstStart: "09:10" } }, uncertain: { startBefore: "09:10" } },
    ],
  },
  {
    id: "greve-total-ano-novo-2027",
    sourceUrl: "https://eco.sapo.pt/2026/12/18/natal-e-passagem-de-ano-marcados-por-greves-nos-transportes-veja-as-datas-das-paralisacoes/",
    publishedAt: "2026-12-18",
    text:
      "Greve total dos maquinistas do Metro do Porto, convocada pelo sindicato SMAQ, das 04h00 de 31 de dezembro de 2026 às 04h00 de 2 de janeiro de 2027. " +
      "Pode não haver metro, incluindo na noite de passagem de ano: os horários listados podem não se realizar.",
    textEn:
      "Full strike by Metro do Porto drivers, called by the SMAQ union, from 04:00 on 31 December 2026 to 04:00 on 2 January 2027. " +
      "There may be no metro, including on New Year's Eve night: the trains listed may not run.",
    period: { from: "2026-12-31T04:00", until: "2027-01-02T04:00", uncertain: true },
  },
  {
    // The hours it covers each day were not announced, so no train is marked: the notice only informs.
    id: "greve-parcial-janeiro-2027",
    sourceUrl: "https://eco.sapo.pt/2026/12/18/natal-e-passagem-de-ano-marcados-por-greves-nos-transportes-veja-as-datas-das-paralisacoes/",
    publishedAt: "2026-12-18",
    text:
      "Greve parcial dos maquinistas do Metro do Porto, convocada pelo sindicato SMAQ, das 04h00 de 2 de janeiro às 04h00 de 9 de janeiro de 2027. " +
      "Pode haver menos metros do que o horário indica; as horas abrangidas não são conhecidas.",
    textEn:
      "Partial strike by Metro do Porto drivers, called by the SMAQ union, from 04:00 on 2 January to 04:00 on 9 January 2027. " +
      "There may be fewer trains than the timetable shows; the hours affected are not known.",
    period: { from: "2027-01-02T04:00", until: "2027-01-09T04:00" },
  },
];

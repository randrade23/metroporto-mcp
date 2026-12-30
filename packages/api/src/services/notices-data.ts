/**
 * What riders must know and the timetable feed does not: special service days, strikes, closures. Reviewed by hand;
 * see the wiki, "Data sources" ("Service notices"), for how to add one. `text` is in our own words, never copied.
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
    rules: [
      { serviceDate: "2026-12-24", lastStart: "20:25", uncertain: { startFrom: "20:00", callsAfter: "21:00" } },
      // 5782 is Aeroporto.
      { serviceDate: "2026-12-25", firstStart: "08:36", stations: { "5782": { firstStart: "09:10" } }, uncertain: { startBefore: "09:10" } },
    ],
  },
  {
    // What does run keeps no published times, so every train left is uncertain. The rules only take out what starts outside
    // the announced hours: the closed lines share the common trunk with trains that run, so they cannot be taken out whole.
    id: "greve-total-ano-novo-2027",
    sourceUrl: "https://www.metrodoporto.pt/pages/630?news_id=667",
    publishedAt: "2026-12-29",
    text:
      "Greve no Metro do Porto: só circulam a linha D e o tronco comum a partir da Senhora da Hora; tudo o resto está encerrado. " +
      "31 de dezembro: das 06h00 às 18h00, linha D só até Santo Ovídio e tronco comum até Estádio do Dragão, com duas viagens por sentido até às 07h00 e depois de 15 em 15 min. " +
      "1 de janeiro: das 09h00 às 20h00, de 20 em 20 min, tronco comum só até Campanhã (estação Estádio do Dragão fechada). " +
      "As horas listadas são do horário habitual e podem não se realizar.",
    period: { from: "2026-12-31T04:00", until: "2027-01-02T04:00", uncertain: true },
    rules: [
      { serviceDate: "2026-12-31", firstStart: "06:00", lastStart: "18:00" },
      { serviceDate: "2027-01-01", firstStart: "09:00", lastStart: "20:00" },
    ],
  },
  {
    // The operator announced small changes only, so no train is marked: the notice only informs.
    id: "greve-parcial-janeiro-2027",
    sourceUrl: "https://www.metrodoporto.pt/pages/337",
    publishedAt: "2026-12-29",
    text:
      "Greve parcial dos maquinistas do Metro do Porto, das 04h00 de 2 de janeiro às 04h00 de 9 de janeiro de 2027. " +
      "A 2 de janeiro e de 4 a 8 de janeiro há pequenos ajustes ao serviço, que as horas listadas podem não incluir: confirme a sua na página de horários do Metro do Porto.",
    period: { from: "2027-01-02T04:00", until: "2027-01-09T04:00" },
  },
];

export interface InsiderTradeSourceItem {
  messageId: number;
  ticker: string;
  company: string;
  title: string;
  publishedAt: string;
  markets: string[];
  body: string;
  url: string;
  detailAvailable: boolean;
}

export type InsiderAction = "buy" | "sell" | "other" | "unknown";

export interface InsiderTrade {
  messageId: number;
  ticker: string;
  company: string;
  title: string;
  publishedAt: Date;
  url: string;
  action: InsiderAction;
  insiderName: string | null;
  role: string | null;
  shares: number | null;
  priceNok: number | null;
  valueNok: number | null;
  holdingAfter: number | null;
  holdingIncreasePct: number | null;
  simultaneousBuyers: number | null;
  dayReturn: number | null;
  weekReturn: number | null;
  monthReturn: number | null;
  detailAvailable: boolean;
}

export interface InsiderStockPerformance {
  dayReturn: number | null;
  weekReturn: number | null;
  monthReturn: number | null;
}

export type InsiderTradeSort =
  | "latest"
  | "value"
  | "buyers"
  | "ownership"
  | "role"
  | "decline";

const BUY_VERBS =
  "bought|purchased|acquired|purchase of|buying|kjøpt|kjøpte|kjøper|ervervet|ervervelse av";
const SELL_VERBS = "sold|sells|selling|sale of|disposed|solgt|solgte|selger|avhendet";
const SHARE_COUNT = new RegExp(
  `\\b(?:${BUY_VERBS}|${SELL_VERBS})\\b[\\s\\S]{0,70}?(\\d[\\d.,\\s\\u00a0]*)\\s+(?:[A-Z0-9.-]+\\s+)?(?:ordinary\\s+)?(?:shares?|aksjer)\\b`,
  "i",
);

function parseInteger(value: string): number | null {
  const parsed = Number(value.replace(/[^\d]/g, ""));
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function parseDecimal(value: string): number | null {
  let text = value.trim().replace(/[\s\u00a0]/g, "").replace(/[.,]+$/, "");
  if (!text) return null;
  const comma = text.lastIndexOf(",");
  const dot = text.lastIndexOf(".");
  if (comma >= 0 && dot >= 0) {
    const decimalAt = Math.max(comma, dot);
    const decimal = text.slice(decimalAt + 1);
    text = `${text.slice(0, decimalAt).replace(/[.,]/g, "")}.${decimal}`;
  } else if (comma >= 0 || dot >= 0) {
    const at = Math.max(comma, dot);
    const decimals = text.length - at - 1;
    // Oslo notices commonly publish per-share prices with four decimals
    // (for example NOK 44.4013 or NOK 44,4013). Three trailing digits remain
    // a thousands group, while one, two or four digits are treated as decimals.
    if (decimals > 0 && (decimals <= 2 || decimals === 4)) {
      text = `${text.slice(0, at).replace(/[.,]/g, "")}.${text.slice(at + 1)}`;
    } else {
      text = text.replace(/[.,]/g, "");
    }
  }
  const parsed = Number(text);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function actionAndShares(body: string): { action: InsiderAction; shares: number | null } {
  const actionText = body.replace(
    new RegExp(
      `\\b(?:no|not|never|did not|has not|have not)\\b[^.!?\\n]{0,60}\\b(?:${BUY_VERBS}|${SELL_VERBS})\\b`,
      "gi",
    ),
    "",
  );
  const match = SHARE_COUNT.exec(actionText);
  if (!match) {
    if (new RegExp(`\\b(?:${BUY_VERBS})\\b`, "i").test(actionText)) {
      return { action: "buy", shares: null };
    }
    if (new RegExp(`\\b(?:${SELL_VERBS})\\b`, "i").test(actionText)) {
      return { action: "sell", shares: null };
    }
    return { action: "unknown", shares: null };
  }
  const verb = match[0].match(new RegExp(`(?:${BUY_VERBS}|${SELL_VERBS})`, "i"))?.[0] ?? "";
  const action = new RegExp(`^(?:${SELL_VERBS})$`, "i").test(verb)
    ? "sell"
    : new RegExp(`^(?:${BUY_VERBS})$`, "i").test(verb)
    ? "buy"
    : "other";
  return { action, shares: parseInteger(match[1]) };
}

function priceInNok(body: string): number | null {
  const patterns = [
    /(?:average\s+price(?:\s+of)?|price\s+of|at\s+(?:an\s+)?average\s+price(?:\s+of)?|at\s+a\s+price\s+of|til\s+(?:en\s+)?(?:gjennomsnittlig\s+)?(?:kurs|pris)(?:\s+på)?|kurs(?:\s+på)?)\s*(NOK|kr\.?|EUR|DKK)\s*([\d][\d.,\s\u00a0]*)/i,
    /\bat\s+(NOK|kr\.?|EUR|DKK)\s*([\d][\d.,\s\u00a0]*)\s+per\s+(?:share|aksje)/i,
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(body);
    if (!match || !/^NOK|kr\.?$/i.test(match[1])) continue;
    const price = parseDecimal(match[2]);
    if (price !== null) return price;
  }
  return null;
}

function holdingAfter(body: string): number | null {
  const pattern = /\b(?:holds?|owns?|holding)\s+([\d][\d.,\s\u00a0]*)\s+(?:ordinary\s+)?(?:shares?|aksjer)\b/gi;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(body)) !== null) {
    const value = parseInteger(match[1]);
    if (value !== null) return value;
  }
  return null;
}

const ROLE_PATTERNS: Array<[RegExp, string]> = [
  [/\b(?:CEO|chief executive officer|group chief executive|administrerende direktør|konsernsjef)\b/i, "CEO"],
  [/\b(?:CFO|chief financial officer|finansdirektør)\b/i, "CFO"],
  [/\b(?:vice[ -]?chair(?:man|person)?|deputy chair(?:man|person)?)\b/i, "Nestleder"],
  [/\b(?:chair(?:man|person|woman)? of the board|board chair|styreleder)\b/i, "Styreleder"],
  [/\b(?:COO|chief operating officer|driftsdirektør)\b/i, "COO"],
  [/\b(?:CTO|chief technology officer)\b/i, "CTO"],
  [/\b(?:board member|director|styremedlem)\b/i, "Styremedlem"],
  [/\b(?:primary insider|primærinnsider|PDMR)\b/i, "Primærinnsider"],
];

function personAndRole(body: string): { name: string | null; role: string | null } {
  const transactionBody = body.split(
    /\b(?:contact persons?|contact|for further information|investor relations|media contact)\b/i,
    1,
  )[0];
  let role: string | null = null;
  let roleMatch: RegExpExecArray | null = null;
  let firstRoleMatch: RegExpExecArray | null = null;
  for (const [pattern, label] of ROLE_PATTERNS) {
    const match = pattern.exec(transactionBody);
    if (match) {
      if (!firstRoleMatch || match.index < firstRoleMatch.index) {
        firstRoleMatch = match;
        role = label;
      }
      if (!roleMatch || match.index < roleMatch.index) roleMatch = match;
    }
  }
  if (!roleMatch) return { name: null, role: null };

  const namedRoleMatch = firstRoleMatch ?? roleMatch;
  const before = transactionBody.slice(Math.max(0, namedRoleMatch.index - 100), namedRoleMatch.index);
  const after = transactionBody.slice(namedRoleMatch.index + namedRoleMatch[0].length, namedRoleMatch.index + namedRoleMatch[0].length + 150);
  const namePattern = /([\p{Lu}][\p{L}'’.-]+(?:\s+[\p{Lu}][\p{L}'’.-]+){1,3})\s*,?\s*$/u;
  const beforeMatch = namePattern.exec(before);
  if (beforeMatch) return { name: beforeMatch[1].trim(), role };
  const relatedInsider = /\b(?:related party to|closely associated with|associated with)[\s\S]{0,150}?([\p{Lu}][\p{L}'’.-]+\s+[\p{Lu}][\p{L}'’.-]+),\s*(?=(?:has|holds|owns|bought|sold|acquired|purchased|is|was)\b)/u.exec(transactionBody);
  if (relatedInsider) return { name: relatedInsider[1].trim(), role };
  const afterMatch = /^\s*(?:and\s+)?([\p{Lu}][\p{L}'’.-]+(?:\s+[\p{Lu}][\p{L}'’.-]+){1,3})\b/u.exec(after);
  return { name: afterMatch?.[1]?.trim() ?? null, role };
}

function normalizeTicker(ticker: string): string {
  return ticker.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export function parseInsiderTrades(
  messages: InsiderTradeSourceItem[],
  performanceByTicker: ReadonlyMap<string, InsiderStockPerformance> = new Map(),
): InsiderTrade[] {
  const trades = messages.map((message): InsiderTrade => {
    const body = message.body ?? "";
    const { action, shares } = actionAndShares(body);
    const priceNok = priceInNok(body);
    const holding = holdingAfter(body);
    const { name, role } = personAndRole(body);
    const publishedAt = new Date(message.publishedAt);
    const performance = performanceByTicker.get(normalizeTicker(message.ticker));
    const ownershipIncreasePct =
      action === "buy" && shares !== null && holding !== null && holding > shares
        ? (shares / (holding - shares)) * 100
        : null;
    return {
      messageId: message.messageId,
      ticker: message.ticker,
      company: message.company,
      title: message.title,
      publishedAt,
      url: message.url,
      action,
      insiderName: name,
      role,
      shares,
      priceNok,
      valueNok: shares !== null && priceNok !== null ? shares * priceNok : null,
      holdingAfter: holding,
      holdingIncreasePct: ownershipIncreasePct,
      simultaneousBuyers: null,
      dayReturn: performance?.dayReturn ?? null,
      weekReturn: performance?.weekReturn ?? null,
      monthReturn: performance?.monthReturn ?? null,
      detailAvailable: message.detailAvailable,
    };
  });

  const buyersByTickerDay = new Map<string, Set<string>>();
  for (const trade of trades) {
    if (trade.action !== "buy" || !trade.insiderName || !Number.isFinite(trade.publishedAt.getTime())) {
      continue;
    }
    const key = `${normalizeTicker(trade.ticker)}|${trade.publishedAt.toISOString().slice(0, 10)}`;
    const buyers = buyersByTickerDay.get(key) ?? new Set<string>();
    buyers.add(trade.insiderName.toLocaleLowerCase("nb-NO"));
    buyersByTickerDay.set(key, buyers);
  }
  for (const trade of trades) {
    if (trade.action !== "buy" || !Number.isFinite(trade.publishedAt.getTime())) continue;
    const key = `${normalizeTicker(trade.ticker)}|${trade.publishedAt.toISOString().slice(0, 10)}`;
    const buyers = buyersByTickerDay.get(key);
    trade.simultaneousBuyers = buyers?.size ?? null;
  }
  return trades.sort((a, b) => b.publishedAt.getTime() - a.publishedAt.getTime());
}

export function sortInsiderTrades(
  trades: InsiderTrade[],
  sort: InsiderTradeSort,
): InsiderTrade[] {
  const value = (trade: InsiderTrade) => trade.valueNok ?? -1;
  const buyers = (trade: InsiderTrade) => trade.simultaneousBuyers ?? -1;
  const ownership = (trade: InsiderTrade) => trade.holdingIncreasePct ?? -1;
  const decline = (trade: InsiderTrade) => trade.monthReturn === null ? 1 : trade.monthReturn;
  const role = (trade: InsiderTrade) => {
    const order = ["CEO", "CFO", "Styreleder", "COO", "CTO", "Styremedlem", "Primærinnsider"];
    const index = order.indexOf(trade.role ?? "");
    return index < 0 ? order.length : index;
  };
  return trades.slice().sort((a, b) => {
    let comparison = 0;
    if (sort === "value") comparison = value(b) - value(a);
    else if (sort === "buyers") comparison = buyers(b) - buyers(a);
    else if (sort === "ownership") comparison = ownership(b) - ownership(a);
    else if (sort === "role") comparison = role(a) - role(b);
    else if (sort === "decline") comparison = decline(a) - decline(b);
    if (comparison === 0) comparison = b.publishedAt.getTime() - a.publishedAt.getTime();
    return comparison;
  });
}

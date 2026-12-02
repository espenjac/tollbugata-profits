import { describe, expect, it } from "vitest";
import type { InsiderTradeSourceItem } from "./insiderTrades";
import { parseInsiderTrades, sortInsiderTrades } from "./insiderTrades";

function item(
  messageId: number,
  publishedAt: string,
  body: string,
): InsiderTradeSourceItem {
  return {
    messageId,
    ticker: "ABC",
    company: "ABC ASA",
    title: "Mandatory notification of trade",
    publishedAt,
    markets: ["XOSL"],
    body,
    url: `https://newsweb.oslobors.no/message/${messageId}`,
    detailAvailable: true,
  };
}

describe("parseInsiderTrades", () => {
  it("parses a disclosed NOK purchase, role and increase in personal holdings", () => {
    const [trade] = parseInsiderTrades([
      item(
        1,
        "2026-12-02T10:00:00Z",
        "Jon Martin Klafstad, director and primary insider, has today bought 2,000 shares for an average price of NOK 85.90 per share. After the purchase, Jon Martin Klafstad owns 23,012 shares.",
      ),
    ], new Map([["ABC", { dayReturn: 0.02, weekReturn: -0.03, monthReturn: -0.12 }]]));

    expect(trade.action).toBe("buy");
    expect(trade.insiderName).toBe("Jon Martin Klafstad");
    expect(trade.role).toBe("Styremedlem");
    expect(trade.shares).toBe(2000);
    expect(trade.priceNok).toBe(85.9);
    expect(trade.valueNok).toBe(171800);
    expect(trade.holdingAfter).toBe(23012);
    expect(trade.holdingIncreasePct).toBeCloseTo((2000 / 21012) * 100);
    expect(trade.simultaneousBuyers).toBe(1);
    expect(trade.dayReturn).toBe(0.02);
    expect(trade.weekReturn).toBe(-0.03);
    expect(trade.monthReturn).toBe(-0.12);
  });

  it("counts distinct same-day buyers and does not treat option exercises as buys", () => {
    const trades = parseInsiderTrades([
      item(1, "2026-12-02T10:00:00Z", "Ola Nordmann, CEO, has today purchased 1.500 shares at an average price of NOK 12,50 per share."),
      item(2, "2026-12-02T11:00:00Z", "Kari Nordmann, CFO, has today bought 2 000 shares at NOK 12.60 per share."),
      item(3, "2026-12-02T12:00:00Z", "The CEO exercised 75,000 share options. No shares were sold."),
    ]);

    expect(trades[0].action).toBe("unknown");
    expect(trades[1].action).toBe("buy");
    expect(trades[1].simultaneousBuyers).toBe(2);
    expect(trades[2].shares).toBe(1500);
    expect(trades[2].valueNok).toBe(18750);
  });

  it("parses trade quantities when the ticker sits between the number and 'shares'", () => {
    const [trade] = parseInsiderTrades([
      item(
        4,
        "2026-11-23T14:30:03Z",
        "On 20 November 2026, Michael Hansen, CEO of DFDS, purchased 6,500 DFDS shares.",
      ),
    ]);
    expect(trade.action).toBe("buy");
    expect(trade.shares).toBe(6500);
    expect(trade.insiderName).toBe("Michael Hansen");
    expect(trade.role).toBe("CEO");
  });

  it("sorts by size, cluster, ownership increase, leadership role and decline", () => {
    const trades = parseInsiderTrades([
      item(1, "2026-12-01T10:00:00Z", "Per Person, board member, bought 1,000 shares at NOK 10 per share."),
      item(2, "2026-12-02T10:00:00Z", "Ola Nordmann, CEO, bought 10,000 shares at NOK 10 per share."),
    ], new Map([["ABC", { dayReturn: null, weekReturn: null, monthReturn: -0.2 }]]));

    expect(sortInsiderTrades(trades, "value")[0].messageId).toBe(2);
    expect(sortInsiderTrades(trades, "role")[0].role).toBe("CEO");
    expect(sortInsiderTrades(trades, "decline")[0].messageId).toBe(2);
    expect(sortInsiderTrades(trades, "latest")[0].messageId).toBe(2);
  });
});

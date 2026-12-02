// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InsiderTradesPage } from "./InsiderTradesPage";

const mockFetch = vi.hoisted(() => ({
  trades: vi.fn(),
  snapshot: vi.fn(),
}));
vi.mock("../lib/api", () => ({
  fetchInsiderTradeFeed: mockFetch.trades,
  fetchMarketSnapshot: mockFetch.snapshot,
}));

function makeFeed() {
  return {
    items: [
      {
        messageId: 2,
        ticker: "ABC",
        company: "ABC ASA",
        title: "Kjøp av aksjer meldt av CEO",
        publishedAt: "2026-12-02T10:00:00Z",
        markets: ["XOSL"],
        body: "Ola Nordmann, CEO, bought 2,000 shares for an average price of NOK 85.90 per share.",
        url: "https://newsweb.oslobors.no/message/2",
        detailAvailable: true,
      },
      {
        messageId: 1,
        ticker: "ABC",
        company: "ABC ASA",
        title: "Salg av aksjer meldt av CFO",
        publishedAt: "2026-12-01T10:00:00Z",
        markets: ["XOSL"],
        body: "Kari Nordmann, CFO, sold 500 shares at an average price of NOK 86 per share.",
        url: "https://newsweb.oslobors.no/message/1",
        detailAvailable: true,
      },
    ],
    fromDate: "2026-11-02",
    toDate: "2026-12-02",
    fetchedAt: "2026-12-02T10:01:00Z",
    source: "live",
    warning: null,
  };
}

describe("InsiderTradesPage", () => {
  afterEach(() => cleanup());

  beforeEach(() => {
    mockFetch.trades.mockReset();
    mockFetch.snapshot.mockReset();
    mockFetch.trades.mockResolvedValue(makeFeed());
    mockFetch.snapshot.mockResolvedValue(null);
  });

  it("shows latest insider trades first and links to the original NewsWeb notice", async () => {
    mockFetch.snapshot.mockResolvedValue({
      universe: {
        stocks: [{ ticker: "ABC", dayReturn: 0.01, weekReturn: 0.05, monthReturn: -0.1 }],
      },
    });
    const { container } = render(<InsiderTradesPage />);

    await screen.findByText("Kjøp av aksjer meldt av CEO");
    const rows = screen.getAllByRole("row");
    expect(rows[1].textContent).toContain("Kjøp av aksjer meldt av CEO");
    expect(rows[2].textContent).toContain("Salg av aksjer meldt av CFO");
    expect(rows[1].textContent).toContain("Dag");
    expect(rows[1].textContent).toContain("7 dager");
    expect(rows[1].textContent).toContain("1 måned");
    expect(screen.getByRole("columnheader", { name: "Handelskurs" })).toBeTruthy();
    expect(rows[1].querySelector(".insider-ticker-link")?.getAttribute("href"))
      .toBe("https://www.nordnet.no/aksjer/kurser/abc-xosl");
    expect(container.querySelector(".insider-performance")?.textContent?.match(/%/g))
      .toHaveLength(3);
    expect(screen.getByRole("link", { name: "Kjøp av aksjer meldt av CEO" }).getAttribute("href"))
      .toBe("https://newsweb.oslobors.no/message/2");
  });

  it("filters by buy and lets the user sort by transaction value", async () => {
    render(<InsiderTradesPage />);
    await screen.findByText("Salg av aksjer meldt av CFO");

    fireEvent.change(screen.getByRole("combobox", { name: "Filtrer transaksjoner" }), {
      target: { value: "buy" },
    });
    expect(screen.queryByText("Salg av aksjer meldt av CFO")).toBeNull();
    expect(screen.getAllByRole("row")).toHaveLength(2);

    fireEvent.change(screen.getByRole("combobox", { name: "Sorter innsidehandler" }), {
      target: { value: "value" },
    });
    expect(screen.getByText("Ola Nordmann")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Oppdater radar" }));
    await waitFor(() => expect(mockFetch.trades).toHaveBeenCalledTimes(2));
  });
});

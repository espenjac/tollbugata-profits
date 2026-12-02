import { useCallback, useEffect, useMemo, useState } from "react";
import { ErrorPanel, InlineNotice, LoadingView } from "../components/ui";
import { formatDateTime, formatNumber } from "../core/format";
import { nordnetUrlForTicker } from "../core/nordnet";
import {
  parseInsiderTrades,
  sortInsiderTrades,
  type InsiderAction,
  type InsiderStockPerformance,
  type InsiderTrade,
  type InsiderTradeSort,
} from "../core/insiderTrades";
import { fetchInsiderTradeFeed, fetchMarketSnapshot } from "../lib/api";

type TradeFilter = "all" | "buy" | "sell";

function percent(value: number | null): string {
  return value === null
    ? "—"
    : new Intl.NumberFormat("nb-NO", {
      style: "percent",
      maximumFractionDigits: 1,
    }).format(value);
}

function nok(value: number | null, maximumFractionDigits = 0): string {
  return value === null
    ? "—"
    : new Intl.NumberFormat("nb-NO", {
      style: "currency",
      currency: "NOK",
      maximumFractionDigits,
    }).format(value);
}

function actionLabel(action: InsiderAction): string {
  if (action === "buy") return "Kjøp";
  if (action === "sell") return "Salg";
  if (action === "other") return "Annet";
  return "Ukjent";
}

export function InsiderTradesPage() {
  const [trades, setTrades] = useState<InsiderTrade[]>([]);
  const [windowStart, setWindowStart] = useState("");
  const [windowEnd, setWindowEnd] = useState("");
  const [source, setSource] = useState("live");
  const [warning, setWarning] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<TradeFilter>("all");
  const [sort, setSort] = useState<InsiderTradeSort>("latest");

  const refresh = useCallback(async (initial = false) => {
    if (initial) setLoading(true);
    else setRefreshing(true);
    setError(null);
    try {
      const [feed, marketSnapshot] = await Promise.all([
        fetchInsiderTradeFeed(),
        fetchMarketSnapshot().catch(() => null),
      ]);
      const performanceByTicker = new Map<string, InsiderStockPerformance>(
        (marketSnapshot?.universe.stocks ?? []).map((stock) => [
          stock.ticker.toUpperCase().replace(/[^A-Z0-9]/g, ""),
          {
            dayReturn: stock.dayReturn,
            weekReturn: stock.weekReturn,
            monthReturn: stock.monthReturn,
          },
        ]),
      );
      setTrades(parseInsiderTrades(feed.items, performanceByTicker));
      setWindowStart(feed.fromDate);
      setWindowEnd(feed.toDate);
      setSource(feed.source);
      setWarning(feed.warning);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : String(loadError));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void refresh(true);
  }, [refresh]);

  const visibleTrades = useMemo(() => {
    const filtered = trades.filter((trade) =>
      filter === "all" || trade.action === filter
    );
    return sortInsiderTrades(filtered, sort);
  }, [filter, sort, trades]);

  if (loading && trades.length === 0) {
    return <LoadingView message="Henter innsidehandler fra NewsWeb …" />;
  }
  if (error && trades.length === 0) {
    return (
      <ErrorPanel
        title="Kunne ikke hente innsidehandler"
        message={error}
        onRetry={() => void refresh(true)}
      />
    );
  }

  return (
    <div className="page insider-trades-page">
      <section className="hero">
        <div className="hero-copy">
          <p className="eyebrow">NewsWeb · Oslo Børs · siste 30 dager</p>
          <h1>Innsidekjøpsradar</h1>
          <p>
            Se kjøp og salg meldt av primærinnsidere. Dataene hentes fra
            NewsWebs meldingskategori for ledertransaksjoner; bare eksplisitt
            oppgitte kjøpsdetaljer brukes i rangeringen.
          </p>
          <div className="hero-meta">
            <span>
              {windowStart && windowEnd
                ? `${windowStart} – ${windowEnd}`
                : "Nyeste tilgjengelige periode"}
            </span>
            <span>{trades.length} meldinger · {source}</span>
          </div>
        </div>
        <div className="hero-actions">
          <button
            className="btn btn-primary"
            type="button"
            disabled={refreshing}
            onClick={() => void refresh()}
          >
            {refreshing ? "Oppdaterer …" : "Oppdater radar"}
          </button>
          <small>NewsWeb-data caches i opptil 15 minutter.</small>
        </div>
      </section>

      {error ? <InlineNotice kind="error">{error}</InlineNotice> : null}
      {warning ? <InlineNotice kind="warning">{warning}</InlineNotice> : null}

      <section className="panel" aria-label="Innsidekjøpsradar">
        <div className="panel-heading">
          <div>
            <p className="eyebrow">Sortering kan endres i kontrollene</p>
            <h2>Transaksjoner ({visibleTrades.length})</h2>
          </div>
          <div className="insider-controls">
            <label>
              Vis
              <select
                aria-label="Filtrer transaksjoner"
                value={filter}
                onChange={(event) => setFilter(event.target.value as TradeFilter)}
              >
                <option value="all">Alle handler</option>
                <option value="buy">Kjøp</option>
                <option value="sell">Salg</option>
              </select>
            </label>
            <label>
              Sorter etter
              <select
                aria-label="Sorter innsidehandler"
                value={sort}
                onChange={(event) => setSort(event.target.value as InsiderTradeSort)}
              >
                <option value="latest">Nyeste først</option>
                <option value="value">Kjøpsverdi (NOK)</option>
                <option value="buyers">Flere kjøpere samme dag</option>
                <option value="ownership">Økning i eierandel</option>
                <option value="role">Ledelsesrolle</option>
                <option value="decline">Størst kursfall siste måned</option>
              </select>
            </label>
          </div>
        </div>

        {visibleTrades.length === 0 ? (
          <div className="no-trade">
            <h3>Ingen handler i dette utvalget</h3>
            <p>Prøv et annet filter eller oppdater NewsWeb-dataene senere.</p>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="insider-trades-table">
              <thead>
                <tr>
                  <th scope="col">Meldt</th>
                  <th scope="col">Selskap · kursutvikling</th>
                  <th scope="col">Type</th>
                  <th scope="col">Innsider / rolle</th>
                  <th scope="col">Antall aksjer</th>
                  <th scope="col">Handelskurs</th>
                  <th scope="col">Kjøpsverdi</th>
                  <th scope="col">Kjøpere samme dag</th>
                  <th scope="col">Økning i beholdning</th>
                  <th scope="col">Kilde</th>
                </tr>
              </thead>
              <tbody>
                {visibleTrades.map((trade) => (
                  <TradeRow key={trade.messageId} trade={trade} />
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="insider-radar-notes">
          <p>
            Kjøpsverdi = antall × oppgitt pris, kun når NewsWeb-meldingen oppgir
            pris i NOK. Økning i beholdning beregnes fra oppgitt beholdning etter
            kjøpet; prosenttallet er ikke økning i selskapets eierandel.
          </p>
          <p>
            Flere kjøpere telles bare når navnene kan leses ut av meldingen.
            Kursutviklingen er dagens endring og 7-dagers/1-månedsavkastning, ikke
            historisk utvikling fram til transaksjonsdatoen. * Ukjente
            opplysninger vises som «—» og påvirker ikke tilgjengelig rangering.
          </p>
          <p>
            Sjekk alltid originalmeldingen og eventuelle vedlegg. NewsWeb-tekster
            varierer, og denne parseren kan overse detaljer eller tolke enkelte
            meldinger feil. Dette er en sorteringshjelp, ikke et kjøpssignal.
          </p>
        </div>
      </section>
    </div>
  );
}

function TradeRow({ trade }: { trade: InsiderTrade }) {
  const nordnetUrl = nordnetUrlForTicker(trade.ticker);
  return (
    <tr>
      <td>{formatDateTime(trade.publishedAt)}</td>
      <td>
        <div className="insider-stock-cell">
          <strong>
            {nordnetUrl ? (
              <a
                className="insider-ticker-link"
                href={nordnetUrl}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`${trade.ticker} hos Nordnet`}
              >
                {trade.ticker}
              </a>
            ) : trade.ticker}
          </strong>
          <span className="muted">{trade.company}</span>
          <div
            className="insider-performance"
            aria-label={`${trade.ticker} kursutvikling`}
          >
            <span><small>Dag</small>{percent(trade.dayReturn)}</span>
            <span><small>7 dager</small>{percent(trade.weekReturn)}</span>
            <span><small>1 måned</small>{percent(trade.monthReturn)}</span>
          </div>
        </div>
      </td>
      <td>
        <span className={`insider-action insider-action-${trade.action}`}>
          {actionLabel(trade.action)}
        </span>
      </td>
      <td>
        {trade.insiderName ?? "—"}
        {trade.role ? <span className="muted"> · {trade.role}</span> : null}
      </td>
      <td>{formatNumber(trade.shares)}</td>
      <td>{trade.priceNok === null ? "—" : nok(trade.priceNok, 4)}</td>
      <td>{nok(trade.action === "buy" ? trade.valueNok : null)}</td>
      <td>
        {trade.simultaneousBuyers === null
          ? "—"
          : trade.simultaneousBuyers > 1
          ? `${trade.simultaneousBuyers} innsidere`
          : "1 kjent"}
      </td>
      <td>{percent(trade.holdingIncreasePct === null ? null : trade.holdingIncreasePct / 100)}</td>
      <td>
        <a href={trade.url} target="_blank" rel="noreferrer">
          {trade.title || "NewsWeb"}
        </a>
      </td>
    </tr>
  );
}

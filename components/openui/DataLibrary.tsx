"use client";

import { createLibrary, defineComponent } from "@openuidev/react-lang";
import { z } from "zod/v4";
import { MarketExplorer } from "./MarketExplorerLibrary";

function TrendLine({ series }: { series: number[] }) {
  if (series.length < 2) return <span aria-label="Trend unavailable">—</span>;
  const low = Math.min(...series);
  const high = Math.max(...series);
  const width = 76;
  const height = 22;
  const points = series.map((value, index) => {
    const x = 1 + index / (series.length - 1) * (width - 2);
    const y = high === low ? height / 2 : height - 2 - (value - low) / (high - low) * (height - 4);
    return x.toFixed(2) + "," + y.toFixed(2);
  }).join(" ");
  return <svg className={series.at(-1)! >= series[0] ? "price-up" : "price-down"} width={width} height={height}
    viewBox={"0 0 " + width + " " + height} role="img" aria-label="7-day price trend">
    <polyline points={points} stroke="currentColor" strokeWidth="1.4" fill="none" />
  </svg>;
}

const DataRow = defineComponent({
  name: "DataRow",
  description: "Rows of market or wallet data with optional trend.",
  props: z.object({ values: z.array(z.string()), trend: z.enum(["", "up", "down"]), series: z.array(z.number()) }),
  component: ({ props }) => (
    <tr>
      {props.values.map((value, index) => index === 0 ? <th key={index} scope="row">{value}</th> :
        <td key={index} className={index === 3 && props.trend ? "price-" + props.trend : undefined}>{value}</td>)}
      {props.values.length === 5 && <td><TrendLine series={props.series} /></td>}
    </tr>
  ),
});

const DataPanel = defineComponent({
  name: "DataPanel",
  description: "Patok market and wallet data table.",
  props: z.object({
    title: z.string(), note: z.string(), headline: z.string(),
    columns: z.array(z.string()), rows: z.array(DataRow.ref),
  }),
  component: ({ props, renderNode }) => (
    <section className="market-card" aria-label={props.title}>
      <div className="data-panel-header">
        <h2>{props.title}</h2>
        {props.headline && <strong>{props.headline}</strong>}
        <p>{props.note}</p>
      </div>
      {props.rows.length ? (
        <div className="data-panel-table" role="region" aria-label={props.title + " table"} tabIndex={0}>
          <table>
            <thead><tr>{props.columns.map((column) => <th key={column} scope="col">{column}</th>)}</tr></thead>
            <tbody>{renderNode(props.rows)}</tbody>
          </table>
        </div>
      ) : <p className="status">No results available.</p>}
    </section>
  ),
});

export const dataOpenUiLibrary = createLibrary({
  root: "MarketExplorer",
  components: [MarketExplorer, DataPanel, DataRow],
});

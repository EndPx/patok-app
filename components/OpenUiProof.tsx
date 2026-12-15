"use client";

import { useState } from "react";
import { Renderer } from "@openuidev/react-lang";
import { patokOpenUiLibrary } from "./openui/PatokLibrary";

type Props = {
  program: string | null;
  loading: boolean;
  error: string | null;
  onRefresh: (reviewId: string) => void;
};

export function OpenUiProof({ program, loading, error, onRefresh }: Props) {
  const [parseErrors, setParseErrors] = useState<string[]>([]);

  return (
    <section className="openui-card" aria-labelledby="openui-proof-title">
      <div className="openui-head">
        <div>
          <h3 id="openui-proof-title">OpenUI quote review</h3>
          <p>
            Rendered from the server’s OpenUI Lang template.
          </p>
        </div>
        <span className="chip">template v1</span>
      </div>

      {loading && !program ? (
        <p className="muted" role="status">
          Generating OpenUI Lang…
        </p>
      ) : error ? (
        <div className="banner banner-error" role="alert">
          <span>Layout unavailable: {error}</span>
        </div>
      ) : program ? (
        <>
          <div className="proof-render">
            <Renderer
              library={patokOpenUiLibrary}
              response={program}
              onAction={(event) => {
                if (event.type === "RefreshQuote") {
                  onRefresh(event.params.reviewId);
                }
              }}
              onError={(errors) => {
                const messages = errors
                  .filter((e) => e.severity !== "warning")
                  .map((e) => `${e.source}: ${e.message}`);
                setParseErrors(messages);
              }}
            />
          </div>
          {parseErrors.length > 0 ? (
            <div className="banner banner-error" style={{ marginTop: 10 }} role="alert">
              <span>Parser OpenUI: {parseErrors.join(" | ")}</span>
            </div>
          ) : null}
          <details className="disclosure" style={{ marginTop: 12, marginBottom: 0 }}>
            <summary>View OpenUI Lang</summary>
            <pre className="openui-lang">{program}</pre>
          </details>
        </>
      ) : null}
    </section>
  );
}

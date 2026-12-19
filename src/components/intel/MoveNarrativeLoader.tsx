"use client";

import { useEffect, useState } from "react";
import { GroundedNarrative } from "@/components/intel/GroundedNarrative";
import { fetchIntelProgressive } from "@/components/intel/fetch";
import type { MoveExplanation } from "@/lib/intelligence/types";
import type { DeskIntelEnvelope, MoveNarrative } from "@/lib/desk-intel/types";

type MoveProps = { ticker: string; explanation?: MoveExplanation };

export function MoveNarrativeLoader(props: MoveProps) {
  return <TickerNarrative key={props.ticker} {...props} />;
}

function TickerNarrative({
  ticker,
  explanation,
}: MoveProps) {
  const [envelope, setEnvelope] = useState<DeskIntelEnvelope<MoveNarrative> | null>(
    null,
  );
  const [pending, setPending] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refining, setRefining] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const timer = window.setTimeout(async () => {
      let painted = false;
      const result = await fetchIntelProgressive<DeskIntelEnvelope<MoveNarrative>>({
        signal,
        url: `/api/intel/move?ticker=${encodeURIComponent(ticker)}`,
        onUpdate: (data, phase) => {
          if (signal.aborted) return;
          painted = true;
          setEnvelope(data);
          setPending(false);
          setRefining(phase === "rules");
        },
      });
      if (signal.aborted) return;
      setPending(false);
      setRefining(false);
      if (!result.ok && !painted) setError(result.error);
    }, 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [ticker]);

  if (error && !envelope && !explanation) {
    return <p className="text-[11px] text-[var(--ib-text-secondary)]">{error}</p>;
  }

  if (!envelope && !explanation) {
    return pending ? (
      <p className="text-[11px] text-[var(--ib-text-muted)]">
        Retrieving grounded narrative…
      </p>
    ) : null;
  }

  return (
    <GroundedNarrative
      explanation={explanation}
      envelope={envelope}
      refining={refining}
    />
  );
}

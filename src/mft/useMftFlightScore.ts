import { useEffect, useState } from 'react';
import type { FlightScore } from '../lib/flightScore';
import { prepareMftFlightScore } from './flightData';
import type { Alignment, MftVisualTimeline } from './visualSignals';

/** Keep asynchronous analysis tied to the recording and alignment being displayed. */
export function useMftFlightScore(timeline: MftVisualTimeline | undefined, alignment: Alignment) {
  const [result, setResult] = useState<{
    timeline: MftVisualTimeline;
    alignment: Alignment;
    score: FlightScore | null;
    error?: string;
  }>();
  useEffect(() => {
    if (!timeline) {
      setResult(undefined);
      return;
    }
    const controller = new AbortController();
    prepareMftFlightScore(timeline, alignment, controller.signal).then(
      score => { if (!controller.signal.aborted) setResult({ timeline, alignment, score }); },
      cause => { if (!controller.signal.aborted) setResult({ timeline, alignment, score: null, error: String(cause) }); },
    );
    return () => controller.abort();
  }, [timeline, alignment]);
  return result?.timeline === timeline && result?.alignment === alignment ? result : undefined;
}

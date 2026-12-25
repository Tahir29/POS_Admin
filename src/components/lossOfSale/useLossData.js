'use client';

import { useCallback, useEffect, useState } from 'react';
import { callApi } from './api';

/** POS answers + loss of sale forms for the admin-wide filter (?from=&to=&store=). */
export function useLossData(query) {
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((n) => n + 1), []);
  const key = `${query}|${tick}`;
  // Each result remembers which filter it was loaded for; a different key means "still loading".
  const [result, setResult] = useState({ key: null, events: [], records: [], error: null });

  useEffect(() => {
    let cancelled = false;
    const q = query ? `?${query}` : '';
    Promise.all([callApi(`/api/loss-of-sale/events${q}`), callApi(`/api/loss-of-sale/records${q}`)])
      .then(([e, r]) => { if (!cancelled) setResult({ key, events: e.rows, records: r.rows, error: null }); })
      .catch((err) => { if (!cancelled) setResult({ key, events: [], records: [], error: err.message }); });
    return () => { cancelled = true; };
  }, [query, key]);

  return {
    events: result.events,
    records: result.records,
    error: result.key === key ? result.error : null,
    loading: result.key !== key,
    reload,
  };
}

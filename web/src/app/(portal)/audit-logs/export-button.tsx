'use client';

/**
 * Consumes the NDJSON export as a stream: rows are counted as chunks arrive (live progress),
 * and the download can be cancelled mid-way, which closes the server-side stream.
 */
import { useRef, useState } from 'react';

export function ExportButton({ filters }: { filters: Record<string, string> }) {
  const [rows, setRows] = useState<number | null>(null);
  const [status, setStatus] = useState<'idle' | 'streaming' | 'done' | 'error'>('idle');
  const abortRef = useRef<AbortController | null>(null);

  async function start() {
    const controller = new AbortController();
    abortRef.current = controller;
    setStatus('streaming');
    setRows(0);
    try {
      const res = await fetch(`/api/v1/audit-logs/export?${new URLSearchParams(filters)}`, {
        credentials: 'same-origin',
        signal: controller.signal,
      });
      if (!res.ok || !res.body) throw new Error(`Export failed (${res.status})`);

      const reader = res.body.getReader();
      const chunks: Uint8Array<ArrayBuffer>[] = [];
      let count = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        for (const byte of value) if (byte === 0x0a) count += 1;
        setRows(count);
      }

      const url = URL.createObjectURL(new Blob(chunks, { type: 'application/x-ndjson' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = `audit-logs-${new Date().toISOString().slice(0, 19).replace(/:/g, '-')}.ndjson`;
      link.click();
      URL.revokeObjectURL(url);
      setStatus('done');
    } catch (err) {
      setStatus(controller.signal.aborted ? 'idle' : 'error');
      if (!controller.signal.aborted) console.error(err);
    }
  }

  return (
    <div className="row">
      {status === 'streaming' ? (
        <>
          <span className="muted">Streaming… {rows?.toLocaleString()} rows</span>
          <button className="danger small" onClick={() => abortRef.current?.abort()}>Cancel</button>
        </>
      ) : (
        <>
          {status === 'done' && <span className="success">{rows?.toLocaleString()} rows exported</span>}
          {status === 'error' && <span className="error">Export failed</span>}
          <button onClick={start}>Export NDJSON</button>
        </>
      )}
    </div>
  );
}

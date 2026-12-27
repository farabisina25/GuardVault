'use client';

export default function PortalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="card">
      <h2>Something went wrong</h2>
      <p className="error">{error.message}</p>
      {error.digest && <p className="muted mono">digest: {error.digest}</p>}
      <button className="secondary" onClick={reset}>
        Try again
      </button>
    </div>
  );
}

'use client';

import { useState } from 'react';
import { apiSend, errorMessage } from '@/lib/api-client';

interface Verification {
  valid: boolean;
  checkedEntries: number;
  headHash: string | null;
  firstBroken: { chainSeq: number; id: string; reason: string } | null;
}

export function VerifyChainButton() {
  const [result, setResult] = useState<Verification | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function verify() {
    setPending(true);
    setError(null);
    try {
      setResult(await apiSend<Verification>('GET', '/audit-logs/verify'));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="row">
      {result?.valid && (
        <span className="success" title={result.headHash ?? ''}>
          ✓ Chain intact · {result.checkedEntries.toLocaleString()} entries
        </span>
      )}
      {result && !result.valid && result.firstBroken && (
        <span className="error">
          ✗ Tampering detected at #{result.firstBroken.chainSeq} ({result.firstBroken.reason})
        </span>
      )}
      {error && <span className="error">{error}</span>}
      <button className="secondary" onClick={verify} disabled={pending}>
        {pending ? 'Verifying…' : 'Verify hash chain'}
      </button>
    </div>
  );
}

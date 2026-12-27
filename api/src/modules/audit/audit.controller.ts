import { once } from 'node:events';
import type { Request, Response } from 'express';
import { db } from '../../db/index.js';
import { requireAuth } from '../../lib/request.js';
import { parseParams } from '../../lib/validation.js';
import { AuditExportQuery, AuditListQuery, AuditSummaryQuery } from './audit.schemas.js';
import * as audit from './audit.service.js';

export async function list(req: Request, res: Response) {
  const auth = requireAuth(req);
  const query = parseParams(AuditListQuery, req.query);
  res.json(await audit.listLogs(auth.tenantId, query));
}

/**
 * Streams NDJSON (one JSON object per line). Respects backpressure: when the socket buffer is full
 * we wait for 'drain' (or 'close' if the client went away) before writing more.
 */
export async function exportNdjson(req: Request, res: Response) {
  const auth = requireAuth(req);
  const filters = parseParams(AuditExportQuery, req.query);
  await audit.recordFor(db, audit.contextOf(req), {
    action: 'audit_log.export',
    resourceType: 'audit_log',
    metadata: { filters },
  });

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  res.status(200).set({
    'Content-Type': 'application/x-ndjson; charset=utf-8',
    'Content-Disposition': `attachment; filename="audit-logs-${stamp}.ndjson"`,
    'Cache-Control': 'no-store',
  });
  res.flushHeaders();

  let exported = 0;
  for await (const batch of audit.exportBatches(auth.tenantId, filters)) {
    for (const row of batch) {
      if (res.destroyed) break;
      if (!res.write(`${JSON.stringify(row)}\n`)) {
        await Promise.race([once(res, 'drain'), once(res, 'close')]);
      }
      exported += 1;
    }
    if (res.destroyed) {
      req.log.info({ exported }, 'audit export aborted by client');
      return;
    }
  }
  res.end();
  req.log.info({ exported }, 'audit export completed');
}

export async function summary(req: Request, res: Response) {
  const auth = requireAuth(req);
  const { hours } = parseParams(AuditSummaryQuery, req.query);
  res.json(await audit.summarize(auth.tenantId, hours));
}

export async function verify(req: Request, res: Response) {
  const auth = requireAuth(req);
  res.json(await audit.verify(auth.tenantId));
}

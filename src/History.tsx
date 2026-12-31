import { useEffect, useState } from 'react';
import type { AuditEvent } from '../shared/types';
import { fieldName, formatTime, Link } from './ui';
import type { Workspace } from './workspace';

export function Events({ events, base }: { events: AuditEvent[]; base?: string }) {
  return (
    <ol className="events">
      {events.map((e) => (
        <li key={e.id} className={e.type}>
          <div className="event-head">
            <strong>{e.summary}</strong>
            <span>
              {e.actor === 'system' ? 'System' : e.actor === 'owner' ? 'Owner' : 'Demo visitor'} · <time dateTime={e.at}>{formatTime(e.at)}</time>
              {base !== undefined && <> · <Link href={`${base}/invoice/${e.invoiceId}`}>Open invoice</Link></>}
            </span>
          </div>
          {e.note && <p className="note">{e.note}</p>}
          {e.changes.length > 0 && (
            <ul className="changes">
              {e.changes.map((c) => (
                <li key={c.field}>
                  <span>{fieldName(c.field)}</span> <del>{c.from ?? 'empty'}</del> <span aria-hidden="true">→</span> <ins>{c.to ?? 'empty'}</ins>
                </li>
              ))}
            </ul>
          )}
        </li>
      ))}
    </ol>
  );
}

export function History({ workspace, base }: { workspace: Workspace; base: string }) {
  const [events, setEvents] = useState<AuditEvent[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    workspace.history().then(setEvents, (e: Error) => setError(e.message));
  }, [workspace]);
  return (
    <>
      <div className="intro">
        <h1>Processing history</h1>
        <p>Every upload, correction, check and decision, newest first. Entries cannot be edited.</p>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {events?.length === 0 && <p className="empty">Nothing has been processed yet.</p>}
      {events && events.length > 0 && <div className="card"><Events events={events} base={base} /></div>}
    </>
  );
}

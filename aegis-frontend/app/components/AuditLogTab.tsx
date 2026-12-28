'use client';

import { useCallback, useEffect, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import type { LogEntry } from '@/lib/log';

const BADGE: Record<LogEntry['kind'], string> = {
    Requested: 'badge-amber',
    Approved: 'badge-green',
    Blocked: 'badge-red',
    'Simulated trade': 'badge-indigo',
};

/** Contract events, read again after each check and every 15 seconds. */
export default function AuditLogTab({ version }: { version: number }) {
    const [entries, setEntries] = useState<LogEntry[] | null>(null);
    const [error, setError] = useState<string | null>(null);

    const load = useCallback(async () => {
        try {
            const data = await (await fetch('/api/events')).json();
            if (data.error) throw new Error(data.error);
            setEntries(data.entries);
            setError(null);
        } catch (e) {
            setError(e instanceof Error ? e.message : 'Unknown error');
        }
    }, []);

    useEffect(() => {
        void load();
        const timer = setInterval(() => void load(), 15_000);
        return () => clearInterval(timer);
    }, [load, version]);

    return (
        <div>
            <h2 className="font-semibold text-base" style={{ marginBottom: 20 }}>Contract events</h2>

            {error && (
                <div className="card" style={{ background: 'var(--red-dim)', padding: '14px 18px', marginBottom: 16 }}>
                    <p className="mono text-xs" style={{ color: 'var(--red)' }}>
                        Could not read events: {error}{entries && ' The list below may be out of date.'}
                    </p>
                </div>
            )}
            {!entries && !error && <p className="mono text-sm" style={{ color: 'var(--text-muted)' }}>Reading events…</p>}
            {entries?.length === 0 && (
                <p className="mono text-sm" style={{ color: 'var(--text-muted)' }}>No events in recent blocks.</p>
            )}

            {entries?.map((entry) => (
                <div key={`${entry.tx}-${entry.kind}`} className="card" style={{ padding: '14px 18px', marginBottom: 12 }}>
                    <div className="flex items-center gap-2.5 mono text-xs">
                        <span className={`badge ${BADGE[entry.kind]}`}>{entry.kind}</span>
                        <span className="font-semibold text-sm" style={{ color: 'var(--cyan)' }}>{entry.token}</span>
                        <span className="flex-1" style={{ color: 'var(--text-muted)' }}>request {entry.tradeId}</span>
                        <span style={{ color: 'var(--text-muted)' }}>block {entry.block}</span>
                        <a href={`https://sepolia.basescan.org/tx/${entry.tx}`} target="_blank" rel="noreferrer"
                            title="View on BaseScan" style={{ color: 'var(--cyan)' }}>
                            <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                    </div>
                    <p className="mono text-xs mt-2" style={{ color: 'var(--text-muted)' }}>
                        Agent {entry.agent.slice(0, 10)}…{entry.agent.slice(-6)}
                        {entry.risks.length > 0 && <span style={{ color: 'var(--red)' }}> · {entry.risks.join(', ')}</span>}
                    </p>
                </div>
            ))}
        </div>
    );
}

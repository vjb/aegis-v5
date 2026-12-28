'use client';

import { useEffect, useRef, useState } from 'react';
import { CheckCircle, Loader2, Search, Trash2, XCircle } from 'lucide-react';
import type { AuditEvent, Verdict } from '@/lib/audit';
import { TOKENS } from '@/lib/tokens';

type Step = Extract<AuditEvent, { type: 'step' }>;
type Model = Omit<Extract<AuditEvent, { type: 'model' }>, 'type'>;
type Run = { id: number; token: string; steps: Step[]; models: Model[]; verdict?: Verdict; error?: string };

/** Replaces the item with the same key, or adds it at the end. */
function upsert<T>(items: T[], item: T, same: (other: T) => boolean): T[] {
    return items.some(same) ? items.map((other) => (same(other) ? { ...other, ...item } : other)) : [...items, item];
}

function apply(run: Run, event: AuditEvent): Run {
    if (event.type === 'step') return { ...run, steps: upsert(run.steps, event, (step) => step.id === event.id) };
    if (event.type === 'verdict') return { ...run, verdict: event.verdict };
    const { type: _, ...model } = event;
    return { ...run, models: upsert(run.models, model, (other) => other.model === model.model) };
}

const TITLE = { APPROVED: 'APPROVED', BLOCKED: 'BLOCKED', ERROR: 'NO RESULT' } as const;

export default function OracleFeed({ request, onComplete }: {
    /** Set by the chat to start a check. `id` makes each request new, even for the same token. */
    request: { id: number; token: string } | null;
    onComplete: (verdict: Verdict) => void;
}) {
    const [runs, setRuns] = useState<Run[]>([]);
    const [token, setToken] = useState(TOKENS[0].symbol);
    const [running, setRunning] = useState(false);
    const feed = useRef<HTMLDivElement>(null);
    const lastRequest = useRef(0);

    const check = async (symbol: string) => {
        const id = Date.now();
        const update = (change: (run: Run) => Run) =>
            setRuns((all) => all.map((run) => (run.id === id ? change(run) : run)));
        setRunning(true);
        setRuns((all) => [...all, { id, token: symbol, steps: [], models: [] }]);

        let verdict: Verdict | null = null;
        try {
            const res = await fetch('/api/audit', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ token: symbol }),
            });
            if (!res.ok || !res.body) throw new Error((await res.json()).error);

            const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
            let buffer = '';
            for (;;) {
                const { done, value } = await reader.read();
                if (done) break;
                const parts = (buffer + value).split('\n\n');
                buffer = parts.pop() ?? '';
                for (const part of parts) {
                    const event: AuditEvent = JSON.parse(part.replace(/^data: /, ''));
                    if (event.type === 'verdict') verdict = event.verdict;
                    update((run) => apply(run, event));
                }
            }
            if (!verdict) throw new Error('The connection closed before there was a result.');
        } catch (e) {
            update((run) => ({ ...run, error: e instanceof Error ? e.message : 'Unknown error' }));
        } finally {
            setRunning(false);
        }
        if (verdict) onComplete(verdict);
    };

    useEffect(() => {
        if (!request || request.id === lastRequest.current || running) return;
        const timer = setTimeout(() => {
            lastRequest.current = request.id;
            void check(request.token);
        }, 0);
        return () => clearTimeout(timer);
        // eslint-disable-next-line react-hooks/exhaustive-deps -- `check` is new on every render
    }, [request, running]);

    useEffect(() => {
        feed.current?.scrollTo({ top: feed.current.scrollHeight, behavior: 'smooth' });
    }, [runs]);

    return (
        <div className="flex flex-col h-full">
            <div className="flex items-center gap-2 px-5 py-4 flex-shrink-0" style={{ borderBottom: '1px solid var(--border)' }}>
                <select value={token} onChange={(e) => setToken(e.target.value)} aria-label="Token" className="inp mono text-xs" style={{ flex: 1, height: 36 }}>
                    <optgroup label="Sample tokens (made-up code)">
                        {TOKENS.filter((t) => t.sample).map((t) => <option key={t.symbol}>{t.symbol}</option>)}
                    </optgroup>
                    <optgroup label="Real tokens on Base">
                        {TOKENS.filter((t) => !t.sample).map((t) => <option key={t.symbol}>{t.symbol}</option>)}
                    </optgroup>
                </select>
                <button onClick={() => void check(token)} disabled={running} className="btn btn-cyan" style={{ height: 36 }}>
                    {running ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />} Check
                </button>
                <button onClick={() => setRuns([])} disabled={running || runs.length === 0} className="btn btn-ghost" title="Clear">
                    <Trash2 className="w-4 h-4" />
                </button>
            </div>

            <div ref={feed} className="flex-1 overflow-y-auto" style={{ padding: '16px 20px' }}>
                {runs.length === 0 && (
                    <p className="mono text-xs text-center" style={{ color: 'var(--text-muted)', paddingTop: 40 }}>
                        Pick a token to check it. This sends test network transactions from the owner&apos;s wallet.
                    </p>
                )}
                {runs.map((run) => (
                    <div key={run.id} style={{ borderBottom: '1px solid var(--border)', paddingBottom: 16, marginBottom: 16 }}>
                        <p className="mono text-xs font-semibold mb-3" style={{ color: 'var(--cyan)' }}>{run.token}</p>

                        {run.steps.map((step) => (
                            <div key={step.id} className="flex items-center gap-2.5 mono text-xs mb-2">
                                {step.status === 'done' && <CheckCircle className="w-3.5 h-3.5 flex-shrink-0" style={{ color: 'var(--green)' }} />}
                                {step.status === 'error' && <XCircle className="w-3.5 h-3.5 flex-shrink-0" style={{ color: 'var(--red)' }} />}
                                {step.status === 'running' && <Loader2 className="w-3.5 h-3.5 animate-spin flex-shrink-0" style={{ color: 'var(--cyan)' }} />}
                                <span style={{ color: step.status === 'error' ? 'var(--red)' : 'var(--text-muted)' }}>{step.label}</span>
                            </div>
                        ))}

                        {run.models.map((model) => (
                            <div key={model.model} className="card mono text-xs" style={{ marginTop: 10, padding: '12px 16px', color: 'var(--text-muted)' }}>
                                <p className="font-semibold" style={{ color: 'var(--indigo)' }}>{model.model}</p>
                                {model.bits && <p className="mt-1">{model.bits}</p>}
                                {model.text && <p className="mt-1" style={model.failed && { color: 'var(--red)' }}>{model.text}</p>}
                            </div>
                        ))}

                        {run.error && (
                            <div className="card mono text-xs" style={{ marginTop: 10, padding: '12px 16px', color: 'var(--red)' }}>{run.error}</div>
                        )}

                        {run.verdict && (
                            <div className={`card slide-in mono text-xs ${run.verdict.status === 'APPROVED' ? 'verdict-approved' : 'verdict-blocked'}`} style={{ marginTop: 10, padding: 16 }}>
                                <p className="font-bold" style={{ color: run.verdict.status === 'APPROVED' ? 'var(--green)' : 'var(--red)' }}>
                                    {TITLE[run.verdict.status]}
                                    {run.verdict.riskCode !== null && ` · risk code ${run.verdict.riskCode}`}
                                </p>
                                {run.verdict.risks.length > 0 && <p className="mt-2" style={{ color: 'var(--red)' }}>{run.verdict.risks.join(', ')}</p>}
                                <p className="mt-2" style={{ color: 'var(--text-muted)' }}>{run.verdict.reason}</p>
                                {([['Request', run.verdict.requestTx], ['Result', run.verdict.reportTx]] as const).map(([label, tx]) => tx && (
                                    <a key={label} href={`https://sepolia.basescan.org/tx/${tx}`} target="_blank" rel="noreferrer" className="block mt-2" style={{ color: 'var(--cyan)' }}>
                                        {label} transaction
                                    </a>
                                ))}
                            </div>
                        )}
                    </div>
                ))}
            </div>
        </div>
    );
}

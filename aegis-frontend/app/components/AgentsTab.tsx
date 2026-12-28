'use client';

import { useCallback, useEffect, useState } from 'react';
import Image from 'next/image';
import { Loader2, Plus, RefreshCw, Trash2 } from 'lucide-react';
import type { Agent } from '@/lib/agents';

const ROBOTS = ['nova', 'cipher', 'rex', 'phantom', 'default'];
const robotFor = (address: string) => `/robots/${ROBOTS[parseInt(address.slice(-2), 16) % ROBOTS.length]}.png`;

export default function AgentsTab() {
    const [agents, setAgents] = useState<Agent[]>([]);
    const [fundsEth, setFundsEth] = useState<string | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    const [showForm, setShowForm] = useState(false);
    const [address, setAddress] = useState('');
    const [budget, setBudget] = useState(0.05);
    const [sending, setSending] = useState(false);

    const load = useCallback(async () => {
        try {
            const data = await (await fetch('/api/agents')).json();
            if (data.error) throw new Error(data.error);
            setAgents(data.agents);
            setFundsEth(data.fundsEth);
            setError(null);
        } catch (e) {
            // Old numbers could be wrong by now, so show none.
            setAgents([]);
            setFundsEth(null);
            setError(e instanceof Error ? e.message : 'Unknown error');
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => { void load(); }, [load]);

    const refresh = () => {
        setLoading(true);
        void load();
    };

    const change = async (body: { action: 'subscribe' | 'revoke'; address: string; budgetEth?: number }) => {
        setSending(true);
        try {
            const res = await fetch('/api/agents', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body),
            });
            const data = await res.json();
            if (data.error) throw new Error(data.error);
            setShowForm(false);
            setAddress('');
            await load();
        } catch (e) {
            setError(e instanceof Error ? e.message : 'Unknown error');
        } finally {
            setSending(false);
        }
    };

    return (
        <div>
            <div className="flex items-center justify-between" style={{ marginBottom: 20 }}>
                <div>
                    <h2 className="font-semibold text-base">Agents</h2>
                    <p className="mono text-xs mt-1.5" style={{ color: 'var(--text-muted)' }}>
                        {loading ? 'Reading the contract…' : `${agents.filter((a) => a.active).length} active`}
                        {fundsEth !== null && <span className="ml-3">The contract holds {fundsEth} test ETH</span>}
                    </p>
                </div>
                <div className="flex items-center gap-2">
                    <button onClick={refresh} className="btn btn-ghost" style={{ padding: '8px 10px' }} title="Read again">
                        <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
                    </button>
                    <button onClick={() => setShowForm((shown) => !shown)} className="btn btn-cyan">
                        <Plus className="w-4 h-4" /> Add agent
                    </button>
                </div>
            </div>

            {error && (
                <div className="card" style={{ background: 'var(--red-dim)', padding: '14px 18px', marginBottom: 16 }}>
                    <p className="mono text-xs" style={{ color: 'var(--red)' }}>{error}</p>
                </div>
            )}

            {showForm && (
                <div className="card slide-in space-y-4" style={{ marginBottom: 24 }}>
                    <label className="block mono text-xs" style={{ color: 'var(--text-muted)' }}>
                        Agent address
                        <input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="0x…" className="inp" />
                    </label>
                    <label className="block mono text-xs" style={{ color: 'var(--text-muted)' }}>
                        Budget: {budget.toFixed(3)} ETH
                        <input type="range" min="0.001" max="1" step="0.001" value={budget}
                            onChange={(e) => setBudget(Number(e.target.value))} style={{ width: '100%' }} />
                    </label>
                    <p className="mono text-xs" style={{ color: 'var(--text-muted)' }}>
                        The agent can ask for checks and make simulated trades up to this budget. Only the owner can
                        change budgets or rules, or withdraw. Agents that act through one Safe share its budget.
                    </p>
                    <button onClick={() => void change({ action: 'subscribe', address, budgetEth: budget })}
                        disabled={sending || !address} className="btn btn-cyan">
                        {sending ? <><Loader2 className="w-4 h-4 animate-spin" /> Sending…</> : 'Set budget'}
                    </button>
                </div>
            )}

            {!loading && agents.length === 0 && !error && (
                <p className="text-center py-16 mono text-sm" style={{ color: 'var(--text-muted)' }}>
                    No agent was added in recent blocks.
                </p>
            )}

            {agents.map((agent) => (
                <div key={agent.address} className="card slide-in flex items-center gap-4" style={{ padding: '18px 20px', marginBottom: 14 }}>
                    <Image src={robotFor(agent.address)} alt="" width={40} height={40} className="rounded-xl"
                        style={agent.active ? undefined : { opacity: 0.4, filter: 'grayscale(1)' }} />
                    <div className="flex-1">
                        <p className="mono text-sm" title={agent.address}>
                            {agent.address.slice(0, 10)}…{agent.address.slice(-6)}
                        </p>
                        <p className="mono text-xs mt-1" style={{ color: agent.active ? 'var(--cyan)' : 'var(--red)' }}>
                            {agent.active ? `${agent.budgetEth} ETH left` : 'No budget'}
                        </p>
                    </div>
                    {agent.active && (
                        <button disabled={sending} className="btn btn-danger" style={{ padding: '6px 12px', fontSize: 12 }}
                            onClick={() => confirm(`Remove the budget of ${agent.address}?`) && void change({ action: 'revoke', address: agent.address })}>
                            <Trash2 className="w-3.5 h-3.5" /> Revoke
                        </button>
                    )}
                </div>
            ))}
        </div>
    );
}

'use client';

import { useCallback, useEffect, useState } from 'react';
import { ExternalLink, Loader2, Save, ToggleLeft, ToggleRight } from 'lucide-react';
import { CHECK_NOT_FINISHED, RISK_BITS } from '@/lib/risks';

type Rules = { riskMask: number; maxTax: number };

export default function FirewallTab() {
    const [saved, setSaved] = useState<Rules | null>(null);
    const [rules, setRules] = useState<Rules | null>(null);
    const [saving, setSaving] = useState(false);
    const [links, setLinks] = useState<string[]>([]);
    const [error, setError] = useState<string | null>(null);

    const load = useCallback(async () => {
        try {
            const data = await (await fetch('/api/firewall')).json();
            if (data.error) throw new Error(data.error);
            setSaved(data);
            setRules(data);
        } catch (e) {
            setError(e instanceof Error ? e.message : 'Unknown error');
        }
    }, []);

    useEffect(() => { void load(); }, [load]);

    const save = async () => {
        if (!rules || !saved) return;
        setSaving(true);
        setError(null);
        setLinks([]);
        try {
            const res = await fetch('/api/firewall', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    riskMask: rules.riskMask === saved.riskMask ? undefined : rules.riskMask,
                    maxTax: rules.maxTax === saved.maxTax ? undefined : rules.maxTax,
                }),
            });
            const data = await res.json();
            if (data.error) throw new Error(data.error);
            setLinks(data.links);
            await load();
        } catch (e) {
            setError(e instanceof Error ? e.message : 'Unknown error');
        } finally {
            setSaving(false);
        }
    };

    const changed = rules && saved && (rules.riskMask !== saved.riskMask || rules.maxTax !== saved.maxTax);

    return (
        <div>
            <h2 className="font-semibold text-base">Rules</h2>
            <p className="mono text-xs mt-1.5" style={{ color: 'var(--text-muted)', marginBottom: 20 }}>
                {rules ? 'A risk that is on blocks the trade. The contract applies these rules.' : error ? 'The rules could not be read.' : 'Reading the contract…'}
            </p>

            {error && (
                <div className="card" style={{ background: 'var(--red-dim)', padding: '12px 16px', marginBottom: 16 }}>
                    <p className="mono text-xs" style={{ color: 'var(--red)' }}>{error}</p>
                </div>
            )}
            {links.map((link) => (
                <a key={link} href={link} target="_blank" rel="noreferrer" className="mono text-xs flex items-center gap-1" style={{ color: 'var(--green)', marginBottom: 12 }}>
                    Saved. View on BaseScan <ExternalLink className="w-3 h-3" />
                </a>
            ))}

            {rules && (
                <>
                    {RISK_BITS.map((risk, bit) => {
                        const always = bit === CHECK_NOT_FINISHED;
                        const on = always || (rules.riskMask & (1 << bit)) !== 0;
                        const Icon = on ? ToggleRight : ToggleLeft;
                        return (
                            <button key={risk.name} disabled={always || saving} aria-pressed={on}
                                onClick={() => setRules({ ...rules, riskMask: rules.riskMask ^ (1 << bit) })}
                                className="card w-full text-left flex items-center gap-4" style={{ padding: '14px 18px', marginBottom: 10 }}>
                                <Icon className="w-5 h-5 flex-shrink-0" style={{ color: on ? 'var(--cyan)' : 'var(--text-muted)' }} />
                                <span className="flex-1">
                                    <span className="mono text-sm font-semibold">{risk.name}</span>{' '}
                                    <span className={`badge ${risk.source === 'AI' ? 'badge-indigo' : 'badge-green'}`}>{risk.source}</span>
                                    <span className="block mono text-xs mt-1" style={{ color: 'var(--text-muted)' }}>{risk.about}</span>
                                </span>
                                <span className="mono text-xs">{always ? 'ALWAYS' : on ? 'ON' : 'OFF'}</span>
                            </button>
                        );
                    })}

                    <label className="card block mono text-xs" style={{ padding: 18, marginTop: 20, color: 'var(--text-muted)' }}>
                        Hidden tax above {rules.maxTax}% counts as a risk
                        <input type="range" min={0} max={50} step={1} value={rules.maxTax} disabled={saving}
                            onChange={(e) => setRules({ ...rules, maxTax: Number(e.target.value) })} style={{ width: '100%' }} />
                        This limit is only given to the AI models. GoPlus does not use it.
                    </label>

                    <button onClick={() => void save()} disabled={!changed || saving} className="btn btn-cyan w-full"
                        style={{ justifyContent: 'center', padding: '12px 0', marginTop: 16 }}>
                        {saving ? <><Loader2 className="w-4 h-4 animate-spin" /> Sending…</> : <><Save className="w-4 h-4" /> Save to the contract</>}
                    </button>
                </>
            )}
        </div>
    );
}

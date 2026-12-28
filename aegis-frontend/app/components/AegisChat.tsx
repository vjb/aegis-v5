'use client';

import { useEffect, useRef, useState } from 'react';
import { BrainCircuit, ChevronRight, Loader2, Send } from 'lucide-react';
import type { Verdict } from '@/lib/audit';
import { findToken } from '@/lib/tokens';

// Lightweight markdown renderer — no external deps, works reliably in Next.js App Router
function renderMd(text: string) {
    const lines = text.split('\n');
    const out: React.ReactNode[] = [];
    let i = 0;
    let k = 0; // Separate key counter — never reused, always increments on push
    while (i < lines.length) {
        const line = lines[i];
        // Numbered list
        if (line.match(/^\d+\. /)) {
            const items: string[] = [];
            while (i < lines.length && lines[i].match(/^\d+\. /)) { items.push(lines[i].replace(/^\d+\. /, '')); i++; }
            out.push(<ol key={k++} style={{ paddingLeft: '1.3em', margin: '0.4em 0 0.6em' }}>{items.map((t, j) => <li key={j} style={{ marginBottom: '0.3em', lineHeight: 1.7 }}>{inlineMd(t)}</li>)}</ol>);
            continue;
        }
        // Bullet list
        if (line.startsWith('- ') || line.startsWith('• ')) {
            const items: string[] = [];
            while (i < lines.length && (lines[i].startsWith('- ') || lines[i].startsWith('• '))) { items.push(lines[i].replace(/^[-•] /, '')); i++; }
            out.push(<ul key={k++} style={{ paddingLeft: '1.3em', margin: '0.4em 0 0.6em' }}>{items.map((t, j) => <li key={j} style={{ marginBottom: '0.3em', lineHeight: 1.7 }}>{inlineMd(t)}</li>)}</ul>);
            continue;
        }
        // Empty line
        if (line.trim() === '') {
            out.push(<div key={k++} style={{ height: '0.5em' }} />);
            i++; continue;
        }
        // Heading
        const heading = line.match(/^#{1,3} (.+)/);
        if (heading) {
            out.push(<p key={k++} style={{ fontWeight: 700, color: 'var(--text-primary)', marginBottom: '0.4em', marginTop: '0.6em' }}>{inlineMd(heading[1])}</p>);
            i++; continue;
        }
        // Normal line
        out.push(<p key={k++} style={{ marginBottom: '0.35em', lineHeight: 1.8 }}>{inlineMd(line)}</p>);
        i++;
    }
    return out;
}

function inlineMd(text: string): React.ReactNode[] {
    // Handle **bold** and `code` inline
    const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/);
    return parts.map((part, i) => {
        if (part.startsWith('**') && part.endsWith('**'))
            return <strong key={i} style={{ color: 'var(--text-primary)', fontWeight: 600 }}>{part.slice(2, -2)}</strong>;
        if (part.startsWith('`') && part.endsWith('`'))
            return <code key={i} style={{ background: 'rgba(56,189,248,0.12)', padding: '1px 5px', borderRadius: 4, fontSize: '0.9em', color: 'var(--cyan)' }}>{part.slice(1, -1)}</code>;
        return part;
    });
}

type Message = {
    id: string;
    role: 'user' | 'aegis';
    text: string;
};

const SUGGESTIONS = [
    'What agents are connected?',
    'Which risks block a trade?',
    'Check MockBRETT',
    'Check HoneypotCoin',
];

/** "check BRETT", "audit BRETT please": the token to check, or null. */
function tokenToCheck(text: string): string | null {
    const symbol = /^(?:audit|check|scan)\s+(\w+)(?:\s+please)?[.!]?$/i.exec(text)?.[1];
    return (symbol && findToken(symbol)?.symbol) || null;
}

function describeVerdict({ status, token, riskCode, risks, reason }: Verdict): string {
    if (status === 'ERROR') return `**${token}: no result.** ${reason}`;
    const found = risks.length > 0 ? ` Risks found: ${risks.join(', ')}.` : '';
    return `**${token}: ${status.toLowerCase()}**, risk code ${riskCode}.${found} ${reason}`;
}

const message = (role: Message['role'], text: string): Message => ({ id: crypto.randomUUID(), role, text });

export default function AegisChat({ onCheck, lastVerdict }: {
    onCheck: (token: string) => void;
    /** The newest result from the feed, repeated here. */
    lastVerdict: Verdict | null;
}) {
    const [messages, setMessages] = useState<Message[]>([{
        id: 'welcome',
        role: 'aegis',
        text: 'Ask about the agents, the rules or recent results, or type "check MockBRETT" to check a token.',
    }]);
    const [input, setInput] = useState('');
    const [waiting, setWaiting] = useState(false);
    const [shownVerdict, setShownVerdict] = useState<Verdict | null>(null);
    const bottom = useRef<HTMLDivElement>(null);

    if (lastVerdict && lastVerdict !== shownVerdict) {
        setShownVerdict(lastVerdict);
        setMessages((all) => [...all, { id: `verdict-${all.length}`, role: 'aegis', text: describeVerdict(lastVerdict) }]);
    }

    useEffect(() => {
        bottom.current?.scrollIntoView({ behavior: 'smooth' });
    }, [messages]);

    const send = async (raw: string) => {
        const text = raw.trim();
        if (!text || waiting) return;
        setInput('');
        const history = [...messages, message('user', text)];
        setMessages(history);

        const token = tokenToCheck(text);
        if (token) {
            setMessages([...history, message('aegis', `Checking **${token}**. Progress is on the right.`)]);
            onCheck(token);
            return;
        }

        setWaiting(true);
        let answer: string;
        try {
            const res = await fetch('/api/chat', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    messages: history.map((m) => ({ role: m.role === 'aegis' ? 'assistant' : 'user', content: m.text })),
                }),
            });
            const data = await res.json();
            if (data.error) throw new Error(data.error);
            answer = data.text;
        } catch (e) {
            answer = `Error: ${e instanceof Error ? e.message : 'unknown'}`;
        }
        setMessages((all) => [...all, message('aegis', answer)]);
        setWaiting(false);
    };

    return (
        <div className="flex flex-col h-full">
            <div className="px-5 py-4 flex-shrink-0 mono text-sm font-semibold" style={{ borderBottom: '1px solid var(--border)', color: 'var(--cyan)' }}>
                AEGIS
            </div>

            <div className="flex-1 overflow-y-auto" style={{ padding: '20px 16px 8px' }}>
                {messages.map((msg) => (
                    <div key={msg.id} className={`flex gap-4 ${msg.role === 'user' ? 'flex-row-reverse' : ''}`}>
                        {msg.role === 'aegis' && (
                            <BrainCircuit className="w-5 h-5 flex-shrink-0" style={{ color: 'var(--cyan)', marginTop: 24 }} />
                        )}
                        <div className="rounded-xl mono text-xs" style={{
                            maxWidth: '85%',
                            padding: '14px 18px',
                            margin: '10px 0',
                            background: msg.role === 'user' ? 'var(--cyan-dim)' : 'var(--bg-card)',
                            border: '1px solid var(--border-bright)',
                            lineHeight: 1.75,
                        }}>
                            {renderMd(msg.text)}
                        </div>
                    </div>
                ))}
                {waiting && <Loader2 className="w-4 h-4 animate-spin" style={{ color: 'var(--cyan)' }} />}
                <div ref={bottom} />
            </div>

            {messages.length === 1 && (
                <div className="px-4 pb-3 flex flex-col gap-2 flex-shrink-0">
                    {SUGGESTIONS.map((suggestion) => (
                        <button key={suggestion} onClick={() => void send(suggestion)} className="btn btn-ghost mono text-xs">
                            <ChevronRight className="w-3 h-3" /> {suggestion}
                        </button>
                    ))}
                </div>
            )}

            <form className="flex gap-2 px-4 py-4 flex-shrink-0" style={{ borderTop: '1px solid var(--border)' }}
                onSubmit={(e) => { e.preventDefault(); void send(input); }}>
                <input value={input} onChange={(e) => setInput(e.target.value)} disabled={waiting} aria-label="Message"
                    placeholder='Ask, or type "check MockBRETT"' className="inp mono text-xs" style={{ flex: 1, height: 40 }} />
                <button disabled={waiting || !input.trim()} className="btn btn-cyan" title="Send" style={{ height: 40 }}>
                    <Send className="w-4 h-4" />
                </button>
            </form>
        </div>
    );
}

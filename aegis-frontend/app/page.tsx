'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Bot, FileText, Shield, SlidersHorizontal, Wallet } from 'lucide-react';
import AgentsTab from './components/AgentsTab';
import FirewallTab from './components/FirewallTab';
import AuditLogTab from './components/AuditLogTab';
import OracleFeed from './components/OracleFeed';
import AegisChat from './components/AegisChat';
import type { Verdict } from '@/lib/audit';

type Tab = 'agents' | 'firewall' | 'log';

type WalletInfo = { owner: string; ownerUrl: string; balanceEth: string; module: string; moduleUrl: string };

// Drag handle between two panels
function DragHandle({ onDrag }: { onDrag: (dx: number) => void }) {
  const dragging = useRef(false);
  const lastX = useRef(0);

  const onMouseDown = (e: React.MouseEvent) => {
    dragging.current = true;
    lastX.current = e.clientX;
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
  };

  useEffect(() => {
    const onMouseMove = (e: MouseEvent) => {
      if (!dragging.current) return;
      const dx = e.clientX - lastX.current;
      lastX.current = e.clientX;
      onDrag(dx);
    };
    const onMouseUp = () => {
      dragging.current = false;
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    return () => { window.removeEventListener('mousemove', onMouseMove); window.removeEventListener('mouseup', onMouseUp); };
  }, [onDrag]);

  return (
    <div
      onMouseDown={onMouseDown}
      style={{
        width: 5,
        flexShrink: 0,
        cursor: 'col-resize',
        background: 'var(--border)',
        transition: 'background 0.15s',
        position: 'relative',
        zIndex: 10,
      }}
      onMouseEnter={e => (e.currentTarget.style.background = 'var(--cyan)')}
      onMouseLeave={e => (e.currentTarget.style.background = 'var(--border)')}
      title="Drag to resize"
    />
  );
}

export default function Home() {
  const [activeTab, setActiveTab] = useState<Tab>('agents');
  const [request, setRequest] = useState<{ id: number; token: string } | null>(null);
  const [lastVerdict, setLastVerdict] = useState<Verdict | null>(null);
  const [checks, setChecks] = useState(0);
  const [wallet, setWallet] = useState<WalletInfo | null>(null);
  const [walletError, setWalletError] = useState<string | null>(null);
  const [checkerUp, setCheckerUp] = useState<boolean | null>(null);

  // Panel widths in percent; the right panel takes the rest
  const [leftPct, setLeftPct] = useState(40);
  const [centerPct, setCenterPct] = useState(32);

  const containerRef = useRef<HTMLDivElement>(null);

  const dragLeft = useCallback((dx: number) => {
    const totalW = containerRef.current?.offsetWidth ?? window.innerWidth;
    const dPct = (dx / totalW) * 100;
    setLeftPct(prev => Math.max(20, Math.min(60, prev + dPct)));
  }, []);

  const dragCenter = useCallback((dx: number) => {
    const totalW = containerRef.current?.offsetWidth ?? window.innerWidth;
    const dPct = (dx / totalW) * 100;
    setCenterPct(prev => Math.max(15, Math.min(45, prev + dPct)));
  }, []);

  const rightPct = Math.max(15, 100 - leftPct - centerPct);

  useEffect(() => {
    const loadWallet = async () => {
      try {
        const data = await (await fetch('/api/wallet')).json();
        if (data.error) throw new Error(data.error);
        setWallet(data);
        setWalletError(null);
      } catch (e) {
        setWalletError(e instanceof Error ? e.message : 'Unknown error');
      }
    };
    void loadWallet();
  }, [checks]);

  useEffect(() => {
    const askDocker = async () => {
      try {
        setCheckerUp((await (await fetch('/api/docker-status')).json()).running);
      } catch {
        setCheckerUp(false);
      }
    };
    void askDocker();
    const timer = setInterval(() => void askDocker(), 10_000);
    return () => clearInterval(timer);
  }, []);

  const startCheck = (token: string) => setRequest((last) => ({ id: (last?.id ?? 0) + 1, token }));

  const tabs: { id: Tab; label: string; icon: React.ElementType }[] = [
    { id: 'agents', label: 'Agents', icon: Bot },
    { id: 'firewall', label: 'Rules', icon: SlidersHorizontal },
    { id: 'log', label: 'Events', icon: FileText },
  ];

  const short = (address: string) => `${address.slice(0, 6)}…${address.slice(-4)}`;
  const checkerColor = checkerUp === null ? 'var(--amber)' : checkerUp ? 'var(--green)' : 'var(--red)';

  return (
    <main className="flex flex-col h-screen" style={{ background: 'var(--bg-base)' }}>
      <header className="flex items-center justify-between px-8 py-4 flex-shrink-0 mono text-xs"
        style={{ borderBottom: '1px solid var(--border)', background: 'var(--bg-surface)', color: 'var(--text-muted)' }}>
        <div className="flex items-center gap-3">
          <Shield className="w-6 h-6" style={{ color: 'var(--cyan)' }} />
          <span className="font-bold text-lg" style={{ color: 'var(--text-primary)' }}>AEGIS</span>
          <span>Base Sepolia test network · simulated trades</span>
        </div>

        <span title="The checker runs in the aegis-oracle-node container. Start it with: docker compose up --build -d" style={{ color: checkerColor }}>
          {checkerUp === null ? 'Looking for the checker…' : checkerUp ? 'Checker running' : 'Checker not running: new checks can't finish'}
        </span>

        {walletError && <span style={{ color: 'var(--red)' }}>{walletError}</span>}
        {wallet && (
          <div className="flex items-center gap-4">
            <a href={wallet.ownerUrl} target="_blank" rel="noreferrer" className="flex items-center gap-2">
              <Wallet className="w-3.5 h-3.5" /> Owner {short(wallet.owner)} · {wallet.balanceEth} test ETH
            </a>
            <a href={wallet.moduleUrl} target="_blank" rel="noreferrer">Contract {short(wallet.module)}</a>
          </div>
        )}
      </header>

      {/* ── Body — 3-column layout with drag-to-resize ── */}
      <div ref={containerRef} className="flex flex-1 min-h-0">

        {/* Left panel — Tabs */}
        <div className="flex flex-col min-h-0" style={{ width: `${leftPct}%` }}>
          <div className="flex items-center gap-1.5 px-5 py-3 flex-shrink-0"
            style={{ borderBottom: '1px solid var(--border)', background: 'rgba(13,20,36,0.5)' }}>
            {tabs.map(t => {
              const Icon = t.icon;
              return (
                <button key={t.id} onClick={() => setActiveTab(t.id)}
                  className={`tab-btn ${activeTab === t.id ? 'active' : ''}`}>
                  <Icon className="w-3.5 h-3.5" />
                  {t.label}
                </button>
              );
            })}
          </div>

          <div className="flex-1 overflow-y-auto" style={{ padding: '20px' }}>
            {activeTab === 'agents' && <AgentsTab />}
            {activeTab === 'firewall' && <FirewallTab />}
            {activeTab === 'log' && <AuditLogTab version={checks} />}
          </div>
        </div>

        {/* Drag handle 1 */}
        <DragHandle onDrag={dragLeft} />

        {/* Center panel — chat */}
        <div className="flex flex-col min-h-0" style={{ width: `${centerPct}%` }}>
          <AegisChat onCheck={startCheck} lastVerdict={lastVerdict} />
        </div>

        {/* Drag handle 2 */}
        <DragHandle onDrag={dragCenter} />

        {/* Right panel — the checks */}
        <div className="flex flex-col min-h-0" style={{ width: `${rightPct}%` }}>
          <OracleFeed request={request} onComplete={(verdict) => { setLastVerdict(verdict); setChecks((n) => n + 1); }} />
        </div>
      </div>
    </main>
  );
}

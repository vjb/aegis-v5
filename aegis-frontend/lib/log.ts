import { riskNames } from './risks.ts';
import { tokenName } from './tokens.ts';

/** The parts of a decoded contract event that the log needs. */
export type ContractEvent = {
    eventName: string;
    args: object;
    blockNumber: bigint;
    transactionHash: string;
};

export type LogEntry = {
    kind: 'Requested' | 'Approved' | 'Blocked' | 'Simulated trade';
    tradeId: string;
    token: string;
    agent: string;
    risks: string[];
    block: string;
    tx: string;
};

type Args = {
    tradeId: bigint;
    agent?: string;
    user?: string;
    token?: string;
    targetToken?: string;
    riskCode?: bigint;
    approved?: boolean;
};

function kindOf(eventName: string, args: Args): LogEntry['kind'] | null {
    if (eventName === 'AuditRequested') return 'Requested';
    if (eventName === 'ClearanceUpdated') return args.approved ? 'Approved' : 'Blocked';
    if (eventName === 'SwapSimulated') return 'Simulated trade';
    return null;
}

/** Newest first. Events the log does not show are left out. */
export function toLogEntries(events: ContractEvent[]): LogEntry[] {
    const entries = events.flatMap((event): LogEntry[] => {
        const args = event.args as Args;
        const kind = kindOf(event.eventName, args);
        if (!kind) return [];
        return [{
            kind,
            tradeId: String(args.tradeId),
            token: tokenName((args.token ?? args.targetToken)!),
            agent: (args.agent ?? args.user)!,
            risks: riskNames(Number(args.riskCode ?? 0)),
            block: String(event.blockNumber),
            tx: event.transactionHash,
        }];
    });
    return entries.reverse();
}

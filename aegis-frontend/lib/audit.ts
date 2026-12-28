/**
 * One token check, from the request to the recorded result.
 *
 * The chain and the checker are passed in, so the rules can be tested without either. The main
 * rule: with no clear result from the checker, nothing is written and the trade stays blocked.
 */
import { riskNames } from './risks.ts';

export type Verdict = {
    status: 'APPROVED' | 'BLOCKED' | 'ERROR';
    token: string;
    /** Null when the checker gave no result. */
    riskCode: number | null;
    risks: string[];
    reason: string;
    requestTx?: string;
    reportTx?: string;
};

type StepStatus = 'running' | 'done' | 'error';

export type AuditEvent =
    | { type: 'step'; id: string; label: string; status: StepStatus }
    | { type: 'model'; model: string; bits?: string; text?: string; failed?: true }
    | { type: 'verdict'; verdict: Verdict };

export type Chain = {
    requestAudit(): Promise<{ hash: string; tradeId: bigint | null; eventIndex?: number }>;
    /** `approved` comes from the contract's own event, or is null if there was none. */
    report(tradeId: bigint, riskCode: number): Promise<{ hash: string; approved: boolean | null }>;
};

/** Runs the checker for one request, passes on each output line, and returns the exit code. */
export type RunChecker = (requestTx: string, eventIndex: number, onLine: (line: string) => void) => Promise<number | null>;

const LOG_LINE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z \[USER LOG\] (.*)$/;
const RISK_LINE = /^Final Risk Code: (\d{1,5})$/;

const userLog = (line: string): string | null => LOG_LINE.exec(line.trim())?.[1] ?? null;

/**
 * Finds the risk code in the checker's output. It must be a whole log line, and there must be
 * exactly one: token code and AI answers also reach the log, and could contain the same words.
 */
export function readRiskCode(lines: string[]): number | null {
    const codes = lines.flatMap((line) => RISK_LINE.exec(userLog(line) ?? '')?.[1] ?? []).map(Number);
    return codes.length === 1 && codes[0] <= 0xffff ? codes[0] : null;
}

function unquote(text: string): string {
    try {
        return String(JSON.parse(text));
    } catch {
        return text; // long answers are cut, which removes the closing quote
    }
}

/** Turns one line of checker output into something to show, or null. */
export function describeLine(line: string): AuditEvent | null {
    const text = userLog(line);
    const match = text && /^\[(GoPlus|BaseScan|AI|GPT-4o|Llama-3)\] (.*)$/.exec(text);
    if (!match) return null;
    const [, source, message] = match;

    if (source === 'AI') {
        const model = /^Asking (.+)$/.exec(message)?.[1];
        if (model) return { type: 'model', model };
        return { type: 'step', id: 'ai', label: `AI review: ${message}`, status: 'error' };
    }
    if (source === 'GoPlus' || source === 'BaseScan') {
        const finished = /^(Risk code|Source|No published source)/.test(message);
        const failed = /^(HTTP|Failed|LOOKUP FAILED)/.test(message);
        return {
            type: 'step',
            id: source,
            label: `${source}: ${message}`,
            status: failed ? 'error' : finished ? 'done' : 'running',
        };
    }
    if (message.startsWith('Risk bits: ')) return { type: 'model', model: source, bits: message.slice(11) };
    if (message.startsWith('Reasoning: ')) return { type: 'model', model: source, text: unquote(message.slice(11)) };
    return { type: 'model', model: source, text: message, failed: true };
}

export async function runAudit(options: {
    token: string;
    chain: Chain;
    runChecker: RunChecker;
    emit: (event: AuditEvent) => void;
}): Promise<Verdict> {
    const { token, chain, runChecker, emit } = options;
    const step = (id: string, label: string, status: StepStatus) => emit({ type: 'step', id, label, status });
    const finish = (result: Omit<Verdict, 'token' | 'risks'>): Verdict => {
        const verdict = { ...result, token, risks: riskNames(result.riskCode ?? 0) };
        emit({ type: 'verdict', verdict });
        return verdict;
    };

    step('request', 'Asking the contract for a check', 'running');
    const request = await chain.requestAudit().catch(() => null);
    if (!request || request.tradeId === null) {
        step('request', 'The request was not recorded', 'error');
        return finish({ status: 'ERROR', riskCode: null, reason: 'The check did not start.' });
    }
    const { hash: requestTx, tradeId, eventIndex = 0 } = request;
    step('request', `Request ${tradeId} recorded`, 'done');

    step('checker', 'Running the checker', 'running');
    const lines: string[] = [];
    // A rejection means Docker is missing or could not start: the same as a failed run.
    const exitCode = await runChecker(requestTx, eventIndex, (line) => {
        lines.push(line);
        const event = describeLine(line);
        if (event) emit(event);
    }).catch(() => null);
    const riskCode = exitCode === 0 ? readRiskCode(lines) : null;
    if (riskCode === null) {
        step('checker', 'The checker gave no result', 'error');
        return finish({
            status: 'ERROR',
            riskCode: null,
            requestTx,
            reason: 'The checker is unavailable or did not finish. Nothing was written, so the trade stays blocked.',
        });
    }
    step('checker', `Checker finished with risk code ${riskCode}`, 'done');

    step('report', 'Writing the result to the contract', 'running');
    const report = await chain.report(tradeId, riskCode).catch(() => null);
    if (!report || report.approved === null) {
        step('report', 'The result could not be confirmed', 'error');
        return finish({
            status: 'ERROR',
            riskCode,
            requestTx,
            reason: 'The result could not be confirmed on chain. Do not treat this token as approved.',
        });
    }
    step('report', 'Result recorded', 'done');

    let reason = 'The contract refused the trade.';
    if (report.approved) {
        reason = riskCode === 0 ? 'No risk was found.' : 'The owner accepts the risks that were found.';
        reason += ' One simulated trade is allowed.';
    }
    return finish({
        status: report.approved ? 'APPROVED' : 'BLOCKED',
        riskCode,
        requestTx,
        reportTx: report.hash,
        reason,
    });
}

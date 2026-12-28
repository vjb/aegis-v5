import { spawn } from 'node:child_process';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { parseEventLogs } from 'viem';
import { runAudit, type Chain, type RunChecker } from '@/lib/audit';
import { checkLocalPost, connect, failed, findAuditRequested, MODULE_ABI } from '@/lib/module';
import { findToken, type Token } from '@/lib/tokens';

export const dynamic = 'force-dynamic';

/** Runs the CRE workflow in its container, in simulation, on a request that is already on chain. */
const runChecker: RunChecker = (requestTx, eventIndex, onLine) =>
    new Promise((resolve, reject) => {
        const child = spawn(
            'docker',
            [
                'exec', 'aegis-oracle-node',
                'cre', 'workflow', 'simulate', '.',
                '--target', 'base-sepolia',
                '--evm-tx-hash', requestTx,
                '--trigger-index', '0', '--evm-event-index', String(eventIndex), '--non-interactive',
            ],
            { cwd: path.resolve(process.cwd(), '..') },
        );
        // Read apart, so half a line from one can't join half a line from the other.
        const readers = [child.stdout, child.stderr].map((input) => {
            const reader = createInterface({ input }).on('line', onLine);
            return new Promise<void>((done) => reader.on('close', done));
        });
        child.on('error', reject);
        child.on('close', (code) => void Promise.all(readers).then(() => resolve(code)));
    });

/** The dashboard acts as the owner: it asks, and it also delivers the result. */
function moduleChain(token: Token): Chain {
    const { module, publicClient, walletClient } = connect();
    return {
        async requestAudit() {
            const hash = await walletClient.writeContract({ ...module, functionName: 'requestAudit', args: [token.address] });
            const { logs } = await publicClient.waitForTransactionReceipt({ hash });
            const found = findAuditRequested(logs, module.address);
            return { hash, tradeId: found?.tradeId ?? null, eventIndex: found?.eventIndex ?? 0 };
        },
        async report(tradeId, riskCode) {
            const hash = await walletClient.writeContract({
                ...module,
                functionName: 'onReportDirect',
                args: [tradeId, BigInt(riskCode)],
            });
            const { logs } = await publicClient.waitForTransactionReceipt({ hash });
            const event = parseEventLogs({ abi: MODULE_ABI, logs, eventName: 'ClearanceUpdated' }).find(
                (log) => log.args.tradeId === tradeId,
            );
            return { hash, approved: event?.args.approved ?? null };
        },
    };
}

export async function POST(request: Request) {
    const refused = checkLocalPost(request);
    if (refused) return refused;
    let token: Token | undefined;
    let chain: Chain;
    try {
        token = findToken(String((await request.json()).token));
        if (!token) return Response.json({ error: 'Unknown token' }, { status: 400 });
        chain = moduleChain(token);
    } catch (error) {
        return failed(error);
    }

    const { symbol } = token;
    const encoder = new TextEncoder();
    let open = true;
    const stream = new ReadableStream({
        async start(controller) {
            await runAudit({
                token: symbol,
                chain,
                runChecker,
                emit: (event) => {
                    if (open) controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
                },
            });
            if (open) controller.close();
        },
        // The page was closed. The check still finishes, and its result is still recorded.
        cancel() {
            open = false;
        },
    });
    return new Response(stream, {
        headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' },
    });
}

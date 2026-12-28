/** Server only: reads ../.env and talks to AegisModule. */
import fs from 'node:fs';
import path from 'node:path';
import { createPublicClient, createWalletClient, decodeEventLog, getAddress, http, parseAbi, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { baseSepolia } from 'viem/chains';

export const EXPLORER = 'https://sepolia.basescan.org';

export const MODULE_ABI = parseAbi([
    'function agentAllowances(address agent) view returns (uint256)',
    'function riskMask() view returns (uint16)',
    'function firewallConfig() view returns (string)',
    'function subscribeAgent(address agent, uint256 budget)',
    'function revokeAgent(address agent)',
    'function setRiskMask(uint16 mask)',
    'function setFirewallConfig(string config)',
    'function requestAudit(address token) returns (uint256 tradeId)',
    'function onReportDirect(uint256 tradeId, uint256 riskCode)',
    'event AuditRequested(uint256 indexed tradeId, address indexed user, address indexed targetToken, string firewallConfig)',
    'event ClearanceUpdated(uint256 indexed tradeId, address indexed agent, address indexed token, uint256 riskCode, bool approved)',
    'event SwapSimulated(uint256 indexed tradeId, address indexed agent, address indexed token, uint256 amountIn, uint256 simulatedAmountOut)',
    'event AgentSubscribed(address indexed agent, uint256 budget)',
]);

export function loadEnv(): Record<string, string> {
    const file = path.resolve(process.cwd(), '../.env');
    if (!fs.existsSync(file)) throw new Error('No .env file. Copy .env.example to .env and fill it in.');
    const env: Record<string, string> = {};
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
        const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
        if (match) env[match[1]] = match[2];
    }
    return env;
}

export function connect() {
    const env = loadEnv();
    if (!env.AEGIS_MODULE_ADDRESS || !env.PRIVATE_KEY) {
        throw new Error('Set AEGIS_MODULE_ADDRESS and PRIVATE_KEY in .env.');
    }
    const key = (env.PRIVATE_KEY.startsWith('0x') ? env.PRIVATE_KEY : `0x${env.PRIVATE_KEY}`) as Hex;
    const account = privateKeyToAccount(key);
    const transport = http(env.BASE_SEPOLIA_RPC_URL || 'https://sepolia.base.org');
    return {
        account,
        module: { address: getAddress(env.AEGIS_MODULE_ADDRESS), abi: MODULE_ABI },
        publicClient: createPublicClient({ chain: baseSepolia, transport }),
        walletClient: createWalletClient({ account, chain: baseSepolia, transport }),
    };
}

/** Recent contract events. Public nodes limit how many blocks one call may cover. */
export async function recentEvents({ module, publicClient }: ReturnType<typeof connect>) {
    const latest = await publicClient.getBlockNumber();
    let lastError: unknown;
    for (const range of [50_000, 9_000, 2_000]) {
        const fromBlock = latest > BigInt(range) ? latest - BigInt(range) : BigInt(0);
        try {
            return await publicClient.getContractEvents({ ...module, fromBlock, strict: true });
        } catch (error) {
            lastError = error;
        }
    }
    throw lastError;
}

/** A message that is safe to show. viem's full messages can include the RPC address and its key. */
export function errorMessage(error: unknown): string {
    if (error && typeof error === 'object' && 'shortMessage' in error) return String(error.shortMessage);
    return error instanceof Error ? error.message : 'Unknown error';
}

export const failed = (error: unknown) => Response.json({ error: errorMessage(error) }, { status: 500 });

/** Finds AuditRequested on AegisModule and its 0-based position within the receipt's logs. */
export function findAuditRequested(
    logs: readonly { address: string; data: Hex; topics: readonly Hex[] }[],
    moduleAddress: string,
): { tradeId: bigint; eventIndex: number } | null {
    const target = moduleAddress.toLowerCase();
    for (const [eventIndex, log] of logs.entries()) {
        if (log.address.toLowerCase() !== target || log.topics.length === 0) continue;
        try {
            const decoded = decodeEventLog({
                abi: MODULE_ABI,
                data: log.data,
                topics: log.topics as [Hex, ...Hex[]],
            });
            if (decoded.eventName === 'AuditRequested') {
                return { tradeId: decoded.args.tradeId, eventIndex };
            }
        } catch {
            // Another event emitted by AegisModule in the same transaction.
        }
    }
    return null;
}

const LOCAL_HOST = /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d{1,5})?$/;

/** Refuses browser requests from other sites or rebinding names before a POST route touches keys. */
export function checkLocalPost(request: Request): Response | null {
    const host = request.headers.get('host')?.trim().toLowerCase() ?? '';
    if (!LOCAL_HOST.test(host)) {
        return Response.json({ error: 'Local dashboard requests only' }, { status: 403 });
    }
    const contentType = request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase();
    if (contentType !== 'application/json') {
        return Response.json({ error: 'Content-Type must be application/json' }, { status: 415 });
    }
    const origin = request.headers.get('origin')?.trim() ?? '';
    try {
        const parsed = new URL(origin);
        if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || parsed.host.toLowerCase() !== host) {
            return Response.json({ error: 'Cross-origin requests are refused' }, { status: 403 });
        }
    } catch {
        return Response.json({ error: 'Cross-origin requests are refused' }, { status: 403 });
    }
    return null;
}

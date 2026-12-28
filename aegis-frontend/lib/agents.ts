/** Server only. */
import { formatEther } from 'viem';
import { recentEvents, type connect } from './module.ts';

export type Agent = { address: `0x${string}`; budgetEth: string; active: boolean };

/** Agents subscribed in the recent blocks that one call can cover. Older ones are not found. */
export async function listAgents(connection: ReturnType<typeof connect>): Promise<Agent[]> {
    const { module, publicClient } = connection;
    const events = await recentEvents(connection);
    const addresses = new Set(
        events.flatMap((event) => (event.eventName === 'AgentSubscribed' ? [event.args.agent] : [])),
    );
    return Promise.all(
        [...addresses].map(async (address) => {
            const budget = await publicClient.readContract({ ...module, functionName: 'agentAllowances', args: [address] });
            return { address, budgetEth: formatEther(budget), active: budget > BigInt(0) };
        }),
    );
}

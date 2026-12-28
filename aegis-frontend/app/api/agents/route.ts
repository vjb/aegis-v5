import { formatEther, getAddress, parseEther } from 'viem';
import { listAgents } from '@/lib/agents';
import { checkLocalPost, connect, EXPLORER, failed } from '@/lib/module';

export const dynamic = 'force-dynamic';

export async function GET() {
    try {
        const connection = connect();
        const [agents, funds] = await Promise.all([
            listAgents(connection),
            connection.publicClient.getBalance({ address: connection.module.address }),
        ]);
        return Response.json({ agents, fundsEth: formatEther(funds) });
    } catch (error) {
        return failed(error);
    }
}

export async function POST(request: Request) {
    const refused = checkLocalPost(request);
    if (refused) return refused;
    try {
        const { action, address, budgetEth } = await request.json();
        const { module, publicClient, walletClient } = connect();

        let hash: `0x${string}`;
        if (action === 'subscribe') {
            const budget = parseEther(String(budgetEth));
            if (budget <= BigInt(0)) return Response.json({ error: 'The budget must be above zero' }, { status: 400 });
            hash = await walletClient.writeContract({ ...module, functionName: 'subscribeAgent', args: [getAddress(address), budget] });
        } else if (action === 'revoke') {
            hash = await walletClient.writeContract({ ...module, functionName: 'revokeAgent', args: [getAddress(address)] });
        } else {
            return Response.json({ error: 'Unknown action' }, { status: 400 });
        }

        const receipt = await publicClient.waitForTransactionReceipt({ hash });
        if (receipt.status !== 'success') throw new Error('The transaction failed');
        return Response.json({ url: `${EXPLORER}/tx/${hash}` });
    } catch (error) {
        return failed(error);
    }
}

import { formatEther } from 'viem';
import { connect, EXPLORER, failed } from '@/lib/module';

export const dynamic = 'force-dynamic';

export async function GET() {
    try {
        const { account, module, publicClient } = connect();
        const balance = await publicClient.getBalance({ address: account.address });
        return Response.json({
            owner: account.address,
            ownerUrl: `${EXPLORER}/address/${account.address}`,
            balanceEth: Number(formatEther(balance)).toFixed(6),
            module: module.address,
            moduleUrl: `${EXPLORER}/address/${module.address}`,
        });
    } catch (error) {
        return failed(error);
    }
}

import { checkLocalPost, connect, EXPLORER, failed } from '@/lib/module';

export const dynamic = 'force-dynamic';

export async function GET() {
    try {
        const { module, publicClient } = connect();
        const [riskMask, config] = await Promise.all([
            publicClient.readContract({ ...module, functionName: 'riskMask' }),
            publicClient.readContract({ ...module, functionName: 'firewallConfig' }),
        ]);
        const { maxTax } = JSON.parse(config);
        return Response.json({ riskMask, maxTax: typeof maxTax === 'number' ? maxTax : 5 });
    } catch (error) {
        return failed(error);
    }
}

/** Sends one transaction for each setting that is given. */
export async function POST(request: Request) {
    const refused = checkLocalPost(request);
    if (refused) return refused;
    try {
        const { riskMask, maxTax } = await request.json();
        if (riskMask !== undefined && !(Number.isInteger(riskMask) && riskMask >= 0 && riskMask <= 0xffff)) {
            return Response.json({ error: 'riskMask must be a 16-bit number' }, { status: 400 });
        }
        if (maxTax !== undefined && !(typeof maxTax === 'number' && maxTax >= 0 && maxTax <= 100)) {
            return Response.json({ error: 'maxTax must be from 0 to 100' }, { status: 400 });
        }

        const { module, publicClient, walletClient } = connect();
        const links: string[] = [];
        const confirm = async (hash: `0x${string}`) => {
            const receipt = await publicClient.waitForTransactionReceipt({ hash });
            if (receipt.status !== 'success') throw new Error('The transaction failed');
            links.push(`${EXPLORER}/tx/${hash}`);
        };
        if (riskMask !== undefined) {
            await confirm(await walletClient.writeContract({ ...module, functionName: 'setRiskMask', args: [riskMask] }));
        }
        if (maxTax !== undefined) {
            const config = JSON.stringify({ maxTax });
            await confirm(await walletClient.writeContract({ ...module, functionName: 'setFirewallConfig', args: [config] }));
        }
        return Response.json({ links });
    } catch (error) {
        return failed(error);
    }
}

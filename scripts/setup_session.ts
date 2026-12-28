/**
 * Owner-only setup for a session-key Safe.
 *
 * Deploys the Safe with SmartSessions pre-installed (if not yet deployed) and sets its budget on
 * AegisModule using the owner's `PRIVATE_KEY`. Agent scripts never hold `PRIVATE_KEY` and cannot
 * call `subscribeAgent` themselves.
 *
 * Usage:
 *   node scripts/setup_session.ts [budgetWei]
 *
 * Output: Prints the Safe address to stdout.
 */
import { getAddress, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import * as dotenv from "dotenv";
import { createOwnerSessionClients, normalizeHexKey } from "./session.ts";

dotenv.config();

const DEFAULT_BUDGET_WEI = 50_000_000_000_000_000n; // 0.05 ETH

const SUBSCRIBE_ABI = [
    {
        name: "subscribeAgent",
        type: "function",
        stateMutability: "nonpayable",
        inputs: [
            { name: "_agent", type: "address" },
            { name: "_budget", type: "uint256" },
        ],
        outputs: [],
    },
] as const;

async function main() {
    const budget = process.argv[2] ? BigInt(process.argv[2]) : DEFAULT_BUDGET_WEI;
    if (budget <= 0n) {
        console.error("ERR: budgetWei must be positive");
        process.exit(1);
    }

    const rawOwnerPk = process.env.PRIVATE_KEY;
    const rawAgentAddress = process.env.AGENT_ADDRESS;
    const rawAgentPk = process.env.AGENT_PRIVATE_KEY;
    const rawModule = process.env.AEGIS_MODULE_ADDRESS;

    if (!rawOwnerPk || (!rawAgentAddress && !rawAgentPk) || !rawModule || !process.env.PIMLICO_API_KEY) {
        console.error(
            "ERR: Set PRIVATE_KEY, AGENT_ADDRESS (or AGENT_PRIVATE_KEY), AEGIS_MODULE_ADDRESS, and PIMLICO_API_KEY",
        );
        process.exit(1);
    }

    const ownerPk = normalizeHexKey(rawOwnerPk);
    const agentAddress: Address = rawAgentAddress
        ? getAddress(rawAgentAddress)
        : privateKeyToAccount(normalizeHexKey(rawAgentPk!)).address;
    const moduleAddress = getAddress(rawModule);

    const clients = await createOwnerSessionClients(ownerPk, agentAddress, moduleAddress);
    const { safeAccount, publicClient, walletClient, pimlicoClient, smartAccountClient } = clients;

    console.error(`OWNER: ${clients.owner.address}`);
    console.error(`SESSION_KEY: ${agentAddress}`);
    console.error(`SAFE: ${safeAccount.address}`);

    const code = await publicClient.getCode({ address: safeAccount.address });
    if (!code || code === "0x") {
        console.error("DEPLOY: Deploying Safe with SmartSessions pre-installed...");
        const deployHash = await smartAccountClient.sendUserOperation({
            calls: [{ to: safeAccount.address, data: "0x" as Hex, value: 0n }],
        });
        await pimlicoClient.waitForUserOperationReceipt({ hash: deployHash });
        console.error("DEPLOY: Safe deployed");
    }

    console.error(`SUBSCRIBE: Setting Safe budget to ${budget} wei...`);
    const subHash = await walletClient.writeContract({
        address: moduleAddress,
        abi: SUBSCRIBE_ABI,
        functionName: "subscribeAgent",
        args: [safeAccount.address, budget],
    });
    const receipt = await publicClient.waitForTransactionReceipt({ hash: subHash });
    if (receipt.status !== "success") throw new Error("subscribeAgent transaction failed");
    console.error(`SUBSCRIBE: Safe budget set (${subHash})`);

    console.log(safeAccount.address);
    process.exit(0);
}

main().catch((err) => {
    console.error(`ERR: ${err.message}`);
    process.exit(1);
});

/**
 * V5 Swap UserOp — Submit triggerSwap via ERC-7579 Session Key
 *
 * The agent signs this UserOp with its SESSION KEY (`AGENT_PRIVATE_KEY`) only.
 * If the Safe's remaining budget is below `amountInWei`, this script stops instead of refilling it.
 *
 * Usage:
 *   node scripts/trigger_swap.ts <tokenAddress> <amountInWei> <amountOutMin>
 *
 * Output: Prints tx hash to stdout.
 */
import { encodeFunctionData, getAddress, type Address } from "viem";
import * as dotenv from "dotenv";
import {
    createAgentSessionClients,
    normalizeHexKey,
    readSafeState,
    requireAgentBudget,
    requireSafeDeployed,
    sendSessionKeyUserOp,
} from "./session.ts";

dotenv.config();

const TRIGGER_SWAP_ABI = [
    {
        name: "triggerSwap",
        type: "function",
        stateMutability: "nonpayable",
        inputs: [
            { name: "_token", type: "address" },
            { name: "_amountIn", type: "uint256" },
            { name: "_amountOutMinimum", type: "uint256" },
        ],
        outputs: [],
    },
] as const;

async function main() {
    const args = process.argv.slice(2);
    if (args.length < 3) {
        console.error("Usage: trigger_swap.ts <tokenAddress> <amountInWei> <amountOutMin>");
        process.exit(1);
    }

    const tokenAddress = getAddress(args[0]) as Address;
    const amountIn = BigInt(args[1]);
    const amountOutMin = BigInt(args[2]);
    if (amountIn <= 0n || amountOutMin <= 0n) {
        console.error("ERR: amountInWei and amountOutMin must both be positive");
        process.exit(1);
    }

    const rawAgentPk = process.env.AGENT_PRIVATE_KEY;
    const rawModule = process.env.AEGIS_MODULE_ADDRESS;

    if (!rawAgentPk || !rawModule || !process.env.PIMLICO_API_KEY) {
        console.error("ERR: Missing AGENT_PRIVATE_KEY, AEGIS_MODULE_ADDRESS, or PIMLICO_API_KEY");
        process.exit(1);
    }

    const moduleAddress = getAddress(rawModule) as Address;
    const clients = await createAgentSessionClients(normalizeHexKey(rawAgentPk), moduleAddress);
    const { safeAddress, publicClient } = clients;

    console.error(`SESSION_KEY: Agent ${clients.agent.address} signing via SmartSessions`);
    console.error(`SAFE: ${safeAddress}`);

    const { code, allowance } = await readSafeState(publicClient, moduleAddress, safeAddress);
    requireSafeDeployed(safeAddress, code);
    requireAgentBudget(allowance, amountIn);
    console.error(`AGENT: Remaining budget ${allowance} wei — OK`);

    const swapData = encodeFunctionData({
        abi: TRIGGER_SWAP_ABI,
        functionName: "triggerSwap",
        args: [tokenAddress, amountIn, amountOutMin],
    });

    console.error(`SWAP: Submitting triggerSwap(${tokenAddress}, ${amountIn}, ${amountOutMin}) via session key...`);
    const txHash = await sendSessionKeyUserOp(swapData, moduleAddress, clients);

    console.log(txHash);
    process.exit(0);
}

main().catch((err) => {
    console.error(`ERR: ${err.message}`);
    process.exit(1);
});

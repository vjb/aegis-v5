/**
 * V5 Audit UserOp — Submit requestAudit via ERC-7579 Session Key
 *
 * The agent signs this UserOp with its SESSION KEY (`AGENT_PRIVATE_KEY`) only.
 * The owner must deploy the Safe and set its budget beforehand with `scripts/setup_session.ts`.
 *
 * Usage:
 *   node scripts/request_audit.ts <tokenAddress>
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

const REQUEST_AUDIT_ABI = [
    {
        name: "requestAudit",
        type: "function",
        stateMutability: "nonpayable",
        inputs: [{ name: "_token", type: "address" }],
        outputs: [],
    },
] as const;

async function main() {
    const args = process.argv.slice(2);
    if (args.length < 1) {
        console.error("Usage: request_audit.ts <tokenAddress>");
        process.exit(1);
    }

    const tokenAddress = getAddress(args[0]) as Address;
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
    requireAgentBudget(allowance, 1n);
    console.error(`AGENT: Remaining budget ${allowance} wei — OK`);

    const auditData = encodeFunctionData({
        abi: REQUEST_AUDIT_ABI,
        functionName: "requestAudit",
        args: [tokenAddress],
    });

    console.error(`AUDIT: Submitting requestAudit(${tokenAddress}) via session key...`);
    const txHash = await sendSessionKeyUserOp(auditData, moduleAddress, clients);

    console.log(txHash);
    process.exit(0);
}

main().catch((err) => {
    console.error(`ERR: ${err.message}`);
    process.exit(1);
});

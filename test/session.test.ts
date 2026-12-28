/** What an agent's session key may do. This checks the permission we ask for, not the Safe that enforces it. */
import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { custom, encodeAbiParameters, parseAbiParameters, toFunctionSelector } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
    buildSession,
    createAgentSessionClients,
    createOwnerSessionClients,
    requireAgentBudget,
    requireSafeDeployed,
} from "../scripts/session.ts";

const agent = "0x1111111111111111111111111111111111111111";
const module = "0x2222222222222222222222222222222222222222";

test("a session key may call two functions, on the module only", () => {
    const { actions } = buildSession(agent, module);
    assert.deepEqual(
        actions.map((action) => [action.actionTarget, action.actionTargetSelector]),
        [
            [module, toFunctionSelector("requestAudit(address)")],
            [module, toFunctionSelector("triggerSwap(address,uint256,uint256)")],
        ],
    );
});

test("agent scripts never read the owner's PRIVATE_KEY or call subscribeAgent", () => {
    for (const file of ["scripts/request_audit.ts", "scripts/trigger_swap.ts"]) {
        const source = fs.readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
        assert.doesNotMatch(source, /\bPRIVATE_KEY\b/, `${file} must not touch PRIVATE_KEY`);
        assert.doesNotMatch(source, /\bsubscribeAgent\b/, `${file} must not refill its own budget`);
    }
});

test("agent scripts stop with a clear message when the Safe is missing or its budget is too low", () => {
    assert.throws(() => requireSafeDeployed(agent, undefined), /setup_session\.ts/);
    assert.throws(() => requireSafeDeployed(agent, "0x"), /setup_session\.ts/);
    assert.doesNotThrow(() => requireSafeDeployed(agent, "0x6001"));

    assert.throws(() => requireAgentBudget(0n, 1n), /no active budget.*setup_session\.ts/);
    assert.throws(() => requireAgentBudget(100n, 500n), /Remaining budget is 100 wei, below the 500 wei needed/);
    assert.doesNotThrow(() => requireAgentBudget(500n, 500n));
});

test("agent derives the exact same Safe address from the owner's public address without PRIVATE_KEY", async () => {
    const ownerPk = "0x0123456789012345678901234567890123456789012345678901234567890123";
    const agentPk = "0xabcdefabcdefabcdefabcdefabcdefabcdefabcdefabcdefabcdefabcdefabcd";
    const ownerAccount = privateKeyToAccount(ownerPk);
    const agentAccount = privateKeyToAccount(agentPk);

    const stubTransport = custom({
        async request({ method }) {
            if (method === "eth_chainId") return "0x14a34";
            if (method === "eth_call") {
                return encodeAbiParameters(parseAbiParameters("bytes"), ["0x6080604052"]);
            }
            throw new Error(`Unexpected RPC method in offline test: ${method}`);
        },
    });

    const ownerClients = await createOwnerSessionClients(ownerPk, agentAccount.address, module, {
        transport: stubTransport,
    });
    const agentClients = await createAgentSessionClients(agentPk, module, {
        ownerAddress: ownerAccount.address,
        transport: stubTransport,
    });
    assert.equal(agentClients.safeAddress, ownerClients.safeAccount.address);
});

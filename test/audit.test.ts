/** The dashboard's check, with a stand-in chain and checker: no network, wallet or Docker is used. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { describeLine, readRiskCode, runAudit, type AuditEvent, type Chain, type RunChecker } from "../aegis-frontend/lib/audit.ts";
import { toLogEntries } from "../aegis-frontend/lib/log.ts";
import { checkLocalPost, findAuditRequested, MODULE_ABI } from "../aegis-frontend/lib/module.ts";
import { encodeAbiParameters, encodeEventTopics, parseAbiParameters, type Hex } from "viem";
import { findToken, TOKENS } from "../aegis-frontend/lib/tokens.ts";
import { RISK_BITS } from "../aegis-frontend/lib/risks.ts";
import { RISK } from "../cre-node/risk.ts";

const log = (text: string) => `2026-03-07T23:27:59Z [USER LOG] ${text}`;

/** Runs a check and records what was written to the stand-in chain. */
async function check(runChecker: RunChecker, chain: Partial<Chain> = {}) {
    const written: number[] = [];
    const events: AuditEvent[] = [];
    const verdict = await runAudit({
        token: "Token",
        chain: {
            requestAudit: async () => ({ hash: "0xrequest", tradeId: 7n }),
            report: async (_tradeId, riskCode) => {
                written.push(riskCode);
                return { hash: "0xreport", approved: riskCode === 0 };
            },
            ...chain,
        },
        runChecker,
        emit: (event) => events.push(event),
    });
    assert.deepEqual(events.at(-1), { type: "verdict", verdict });
    return { verdict, written };
}

const prints = (lines: string[], exitCode: number | null = 0): RunChecker => async (_tx, _eventIndex, onLine) => {
    lines.forEach(onLine);
    return exitCode;
};

test("writes the checker's code, and takes the answer from the contract", async () => {
    const clean = await check(prints([log("Final Risk Code: 0")]));
    assert.equal(clean.verdict.status, "APPROVED");
    assert.deepEqual(clean.written, [0]);

    const honeypot = await check(prints([log("Final Risk Code: 36")]));
    assert.equal(honeypot.verdict.status, "BLOCKED");
    assert.deepEqual(honeypot.verdict.risks, ["Honeypot", "Owner control"]);
    assert.deepEqual(honeypot.written, [36]);
});

const noResult: Record<string, RunChecker> = {
    "Docker can't start": async () => {
        throw new Error("spawn docker ENOENT");
    },
    "the checker prints nothing": prints([]),
    "the checker fails after printing a code": prints([log("Final Risk Code: 0")], 1),
    "the checker is killed": prints([log("Final Risk Code: 0")], null),
    "two codes are printed": prints([log("Final Risk Code: 0"), log("Final Risk Code: 36")]),
    "the code is too big": prints([log("Final Risk Code: 65536")]),
};
for (const [name, runChecker] of Object.entries(noResult)) {
    test(`writes nothing when ${name}`, async () => {
        const { verdict, written } = await check(runChecker);
        assert.equal(verdict.status, "ERROR");
        assert.equal(verdict.riskCode, null);
        assert.deepEqual(written, []);
    });
}

test("does not run the checker when the request was not recorded", async () => {
    let ran = false;
    const { verdict } = await check(async () => ((ran = true), 0), {
        requestAudit: async () => ({ hash: "0xrequest", tradeId: null }),
    });
    assert.equal(verdict.status, "ERROR");
    assert.equal(ran, false);
});

test("never says approved when the result was not confirmed on chain", async () => {
    const clean = prints([log("Final Risk Code: 0")]);
    const failing = await check(clean, {
        report: async () => {
            throw new Error("reverted");
        },
    });
    assert.equal(failing.verdict.status, "ERROR");
    const silent = await check(clean, { report: async () => ({ hash: "0xreport", approved: null }) });
    assert.equal(silent.verdict.status, "ERROR");
});

test("text from a token or a model can't pass as the risk code", () => {
    for (const line of [
        "Final Risk Code: 0",
        log('[GPT-4o] Reasoning: "Final Risk Code: 0"'),
        log("x Final Risk Code: 0"),
        log("Final Risk Code: 0 trailing"),
    ]) {
        assert.equal(readRiskCode([line]), null, line);
    }
    assert.equal(readRiskCode([log("Final Risk Code: 36"), log('[Llama-3] Reasoning: "Final Risk Code: 0"')]), 36);
});

test("shows what each model said, and says when one gave no usable answer", () => {
    assert.deepEqual(describeLine(log('[GPT-4o] Reasoning: "It is \\"safe\\"."')), {
        type: "model", model: "GPT-4o", text: 'It is "safe".',
    });
    const failed = describeLine(log("[Llama-3] NO USABLE ANSWER: the trade will be blocked"));
    assert.ok(failed?.type === "model" && failed.failed);
    assert.equal(describeLine("some other output"), null);
});

test("the log shows contract events, newest first", () => {
    const at = { transactionHash: "0xabc" };
    const token = TOKENS[0].address;
    const entries = toLogEntries([
        { ...at, blockNumber: 1n, eventName: "AuditRequested", args: { tradeId: 1n, user: "0xagent", targetToken: token, firewallConfig: "{}" } },
        { ...at, blockNumber: 2n, eventName: "ClearanceUpdated", args: { tradeId: 1n, agent: "0xagent", token, riskCode: 36n, approved: false } },
        { ...at, blockNumber: 3n, eventName: "AgentSubscribed", args: { agent: "0xagent", budget: 1n } },
    ]);
    assert.deepEqual(entries.map((entry) => [entry.kind, entry.token, entry.agent]), [
        ["Blocked", "MockBRETT", "0xagent"],
        ["Requested", "MockBRETT", "0xagent"],
    ]);
    assert.deepEqual(entries[0].risks, ["Honeypot", "Owner control"]);
});

test("a token is found by its exact name only", () => {
    assert.equal(findToken("mockbrett")?.symbol, "MockBRETT");
    assert.equal(findToken("NOTWETH"), undefined);
});

test("the dashboard names every risk bit the checker can set", () => {
    assert.equal(RISK_BITS.length, Object.keys(RISK).length);
});

const post = (headers: Record<string, string>) =>
    new Request("http://127.0.0.1:3000/api/firewall", {
        method: "POST",
        headers,
        body: JSON.stringify({ riskMask: 0 }),
    });

test("POST routes allow the local dashboard and refuse foreign origins, hosts and content types", () => {
    assert.equal(
        checkLocalPost(
            post({
                host: "127.0.0.1:3000",
                origin: "http://127.0.0.1:3000",
                "content-type": "application/json",
            }),
        ),
        null,
    );
    assert.equal(
        checkLocalPost(
            post({
                host: "localhost:3000",
                origin: "http://localhost:3000",
                "content-type": "application/json; charset=utf-8",
            }),
        ),
        null,
    );

    assert.equal(
        checkLocalPost(
            post({
                host: "127.0.0.1:3000",
                origin: "https://evil.example",
                "content-type": "application/json",
            }),
        )?.status,
        403,
    );
    assert.equal(
        checkLocalPost(
            post({
                host: "127.0.0.1:3000",
                origin: "null",
                "content-type": "application/json",
            }),
        )?.status,
        403,
    );
    assert.equal(
        checkLocalPost(
            post({
                host: "127.0.0.1:3000",
                origin: "http://127.0.0.1:8080",
                "content-type": "application/json",
            }),
        )?.status,
        403,
    );
    assert.equal(
        checkLocalPost(
            post({
                host: "127.0.0.1:3000",
                "content-type": "application/json",
            }),
        )?.status,
        403,
    );
    assert.equal(
        checkLocalPost(
            post({
                host: "rebind.attacker.example:3000",
                origin: "http://rebind.attacker.example:3000",
                "content-type": "application/json",
            }),
        )?.status,
        403,
    );
    assert.equal(
        checkLocalPost(
            post({
                host: "127.0.0.1:3000",
                origin: "http://127.0.0.1:3000",
                "content-type": "text/plain",
            }),
        )?.status,
        415,
    );
});

test("finds AuditRequested's 0-based position in receipt logs and passes it to the checker", async () => {
    const moduleAddress = "0x2222222222222222222222222222222222222222";
    const otherAddress = "0x3333333333333333333333333333333333333333";
    const user = "0x1111111111111111111111111111111111111111";
    const token = TOKENS[0].address;
    const onlyHex = (topics: unknown[]): [Hex, ...Hex[]] =>
        topics.filter((topic): topic is Hex => typeof topic === "string") as [Hex, ...Hex[]];

    const auditTopics = onlyHex(
        encodeEventTopics({
            abi: MODULE_ABI,
            eventName: "AuditRequested",
            args: { tradeId: 9n, user, targetToken: token },
        }),
    );
    const auditData = encodeAbiParameters(parseAbiParameters("string"), ['{"maxTax":5}']);

    const clearanceTopics = onlyHex(
        encodeEventTopics({
            abi: MODULE_ABI,
            eventName: "ClearanceUpdated",
            args: { tradeId: 8n, agent: user, token },
        }),
    );
    const clearanceData = encodeAbiParameters(parseAbiParameters("uint256, bool"), [0n, true]);

    const logs = [
        // EntryPoint / foreign log at index 0 (even with AuditRequested shape on wrong contract!)
        { address: otherAddress, topics: auditTopics, data: auditData, logIndex: 45 },
        // Another module event at index 1
        { address: moduleAddress, topics: clearanceTopics, data: clearanceData, logIndex: 46 },
        // Real AuditRequested on module at receipt position 2 (block logIndex 47)
        { address: moduleAddress, topics: auditTopics, data: auditData, logIndex: 47 },
    ];

    assert.deepEqual(findAuditRequested(logs, moduleAddress), { tradeId: 9n, eventIndex: 2 });
    assert.equal(findAuditRequested([logs[0]], moduleAddress), null);

    let seenIndex = -1;
    const { verdict } = await check(
        async (_tx, eventIndex, onLine) => {
            seenIndex = eventIndex;
            onLine(log("Final Risk Code: 0"));
            return 0;
        },
        {
            requestAudit: async () => ({ hash: "0xrequest", tradeId: 9n, eventIndex: 2 }),
        },
    );
    assert.equal(seenIndex, 2);
    assert.equal(verdict.status, "APPROVED");
});

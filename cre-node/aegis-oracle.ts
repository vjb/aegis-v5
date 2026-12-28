/**
 * Aegis checker: a Chainlink CRE workflow.
 *
 * It wakes on AegisModule's AuditRequested event, asks GoPlus about the token, fetches the token's
 * source code, has two AI models read it, and reports one 16-bit risk code for the request.
 * Every failure adds `RISK.checkIncomplete`, which the contract always blocks on.
 *
 * The decisions are in risk.ts; this file does the network calls.
 */
import {
    bytesToHex,
    ConfidentialHTTPClient,
    EVMClient,
    getNetwork,
    handler,
    hexToBase64,
    Runner,
    text,
    TxStatus,
    type EVMLog,
    type Runtime,
} from "@chainlink/cre-sdk";
import { encodeAbiParameters, parseAbiParameters } from "viem";
import { AUDIT_REQUESTED_TOPIC, decodeAuditRequested } from "./event";
import {
    goPlusRisk,
    oneLine,
    readMaxTax,
    reviewSource,
    RISK,
    templateSafeJson,
    type AskModel,
    type HttpReply,
} from "./risk";
import { SAMPLE_TOKENS } from "./sample-tokens";

type Config = {
    /** AegisModule address. The name is kept because deployed configs use it. */
    vaultAddress: string;
    chainSelectorName: string;
};

/**
 * Base mainnet. AegisModule runs on Base Sepolia, where GoPlus has no data, so real tokens are
 * looked up on mainnet by address.
 */
const TOKEN_CHAIN_ID = 8453;

type HttpRequest = {
    url: string;
    method: "GET" | "POST";
    multiHeaders?: Record<string, { values: string[] }>;
    bodyString?: string;
};

/**
 * Runs in Chainlink's enclave. A request names a secret as {{.ID}} in a header, and the enclave
 * fills it in, so this code never holds the key.
 */
const send = (runtime: Runtime<Config>, request: HttpRequest, secretId?: string): HttpReply => {
    const response = new ConfidentialHTTPClient()
        .sendRequest(runtime, {
            vaultDonSecrets: secretId ? [{ key: secretId }] : [],
            request: { ...request, timeout: "10s" }, // the longest Chainlink allows
        })
        .result();
    return { statusCode: response.statusCode, body: text(response) };
};

const checkGoPlus = (runtime: Runtime<Config>, token: string): number => {
    const sample = SAMPLE_TOKENS[token];
    if (sample) {
        runtime.log(`[GoPlus] SAMPLE DATA for ${sample.name}`);
        return goPlusRisk(sample.goplus);
    }
    runtime.log("[GoPlus] Fetching");
    try {
        const reply = send(runtime, {
            url: `https://api.gopluslabs.io/api/v1/token_security/${TOKEN_CHAIN_ID}?contract_addresses=${token}`,
            method: "GET",
        });
        if (reply.statusCode === 200) return goPlusRisk(JSON.parse(reply.body).result?.[token]);
        runtime.log(`[GoPlus] HTTP ${reply.statusCode}`);
    } catch (error) {
        runtime.log(`[GoPlus] Failed: ${oneLine(error, 200)}`);
    }
    return RISK.checkIncomplete;
};

/** Returns null when the lookup failed. An empty source means the code was never published. */
const fetchSource = (
    runtime: Runtime<Config>,
    token: string,
): { name: string; source: string } | null => {
    const sample = SAMPLE_TOKENS[token];
    if (sample) {
        runtime.log(`[BaseScan] SAMPLE DATA for ${sample.name}`);
        return sample;
    }
    runtime.log("[BaseScan] Fetching source");
    let address = token;
    try {
        // Etherscan only takes its key in the address, where the enclave can't fill it in.
        const key = runtime.getSecret({ id: "AEGIS_BASESCAN_SECRET" }).result().value;
        for (let hop = 0; hop < 2; hop++) {
            const reply = send(runtime, {
                url: `https://api.etherscan.io/v2/api?chainid=${TOKEN_CHAIN_ID}&module=contract&action=getsourcecode&address=${address}&apikey=${key}`,
                method: "GET",
            });
            if (reply.statusCode !== 200) return null;
            const body = JSON.parse(reply.body);
            const contract = body.status === "1" ? body.result?.[0] : undefined;
            if (typeof contract?.SourceCode !== "string") return null;
            if (contract.Proxy !== "1") {
                return { name: String(contract.ContractName), source: contract.SourceCode };
            }
            if (!contract.Implementation) return null;
            address = contract.Implementation; // a proxy: read the code it points to
        }
    } catch {
        // Not logging the error: its text could include the address with the key in it.
    }
    return null;
};

const chatModel =
    (runtime: Runtime<Config>, url: string, model: string, secretId: string): AskModel =>
    (messages) =>
        send(
            runtime,
            {
                url,
                method: "POST",
                multiHeaders: {
                    Authorization: { values: [`Bearer {{.${secretId}}}`] },
                    "Content-Type": { values: ["application/json"] },
                },
                bodyString: templateSafeJson({
                    model,
                    temperature: 0,
                    response_format: { type: "json_object" },
                    messages,
                }),
            },
            secretId,
        );

const checkSource = (runtime: Runtime<Config>, token: string, maxTax: number): number => {
    const log = (line: string) => runtime.log(line);

    const contract = fetchSource(runtime, token);
    if (!contract) {
        log("[BaseScan] LOOKUP FAILED: the trade will be blocked");
        return RISK.checkIncomplete;
    }
    if (!contract.source) {
        log("[BaseScan] No published source, so the AI models have nothing to read");
        return RISK.unverifiedCode;
    }
    log(`[BaseScan] Source: ${contract.source.length} chars`);

    return reviewSource(
        { ...contract, maxTax },
        [
            {
                name: "GPT-4o",
                ask: chatModel(
                    runtime,
                    "https://api.openai.com/v1/chat/completions",
                    "gpt-4o",
                    "AEGIS_OPENAI_SECRET",
                ),
            },
            {
                name: "Llama-3",
                ask: chatModel(
                    runtime,
                    "https://api.groq.com/openai/v1/chat/completions",
                    "llama-3.1-8b-instant",
                    "AEGIS_GROQ_SECRET",
                ),
            },
        ],
        log,
    );
};

const onAuditRequested = (runtime: Runtime<Config>, log: EVMLog): string => {
    const { tradeId, token, firewallConfig } = decodeAuditRequested({
        topics: log.topics.map(bytesToHex),
        data: bytesToHex(log.data),
    });

    runtime.log(`Checking ${token}`);
    const tokenRisk = checkGoPlus(runtime, token);
    runtime.log(`[GoPlus] Risk code: ${tokenRisk}`);
    const riskCode = tokenRisk | checkSource(runtime, token, readMaxTax(firewallConfig));

    // The dashboard reads this exact line.
    runtime.log(`Final Risk Code: ${riskCode}`);

    const report = runtime
        .report({
            encodedPayload: hexToBase64(
                encodeAbiParameters(parseAbiParameters("uint256 tradeId, uint256 riskCode"), [
                    tradeId,
                    BigInt(riskCode),
                ]),
            ),
            encoderName: "evm",
            signingAlgo: "ecdsa",
            hashingAlgo: "keccak256",
        })
        .result();

    const result = evmClient(runtime.config)
        .writeReport(runtime, {
            receiver: runtime.config.vaultAddress,
            report,
            gasConfig: { gasLimit: "500000" },
        })
        .result();
    if (result.txStatus !== TxStatus.SUCCESS) {
        throw new Error(`Report was not written: ${result.errorMessage || result.txStatus}`);
    }
    return "Check finished";
};

const evmClient = (config: Config): EVMClient => {
    const network = getNetwork({ chainFamily: "evm", chainSelectorName: config.chainSelectorName });
    if (!network) throw new Error(`Unknown network: ${config.chainSelectorName}`);
    return new EVMClient(network.chainSelector.selector);
};

const initWorkflow = (config: Config) => [
    handler(
        evmClient(config).logTrigger({
            addresses: [hexToBase64(config.vaultAddress)],
            topics: [
                { values: [hexToBase64(AUDIT_REQUESTED_TOPIC)] },
                { values: [] },
                { values: [] },
                { values: [] },
            ],
        }),
        onAuditRequested,
    ),
];

export async function main() {
    const runner = await Runner.newRunner<Config>();
    await runner.run(initWorkflow);
}

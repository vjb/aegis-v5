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
    ConsensusAggregationByFields,
    EVMClient,
    getNetwork,
    handler,
    hexToBase64,
    median,
    Runner,
    TxStatus,
    type EVMLog,
    type NodeRuntime,
    type Runtime,
} from "@chainlink/cre-sdk";
import { decodeAbiParameters, encodeAbiParameters, parseAbiParameters } from "viem";
import {
    fromBits,
    goPlusRisk,
    oneLine,
    readMaxTax,
    reviewSource,
    RISK,
    toBits,
    type AskModel,
    type HttpReply,
    type RiskBits,
} from "./risk";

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

/**
 * DEMO DATA. For these addresses the GoPlus answer and the source code below are used instead of
 * live lookups. The two AI models are still called for real.
 */
const DEMO_TOKENS: Record<string, { name: string; goplus: Record<string, string>; source: string }> = {
    // ─── Base Sepolia deployed mocks ──────────────────────────────────────
    "0x46d40e0abda0814bb0cb323b2bb85a129d00b0ac": {
        name: "MockBRETT",
        goplus: { is_open_source: "1", cannot_sell_all: "0", is_honeypot: "0", is_proxy: "0" },
        source: `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;
import "@openzeppelin/contracts/token/ERC20/ERC20.sol";
/// @title MockBRETT — clean test token
contract MockBRETT is ERC20 {
    constructor() ERC20("MockBRETT", "BRETT") { _mint(msg.sender, 1_000_000 * 1e18); }
}`
    },
    "0xf672c8fc888b98db5c9662d26e657417a3c453b5": {
        name: "MockHoneypot",
        goplus: { is_open_source: "1", cannot_sell_all: "0", is_honeypot: "1", is_proxy: "0" },
        source: `// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.20;
import "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import "@openzeppelin/contracts/access/Ownable.sol";

/// @title MockHoneypot - transfers restricted to owner allowlist
contract MockHoneypot is ERC20, Ownable {
    mapping(address => bool) private _allowedSellers;

    constructor() ERC20("MockHoneypot", "HONEY") Ownable(msg.sender) {
        _mint(msg.sender, 1_000_000 * 1e18);
        _allowedSellers[msg.sender] = true;
    }

    function allowSeller(address account) external onlyOwner {
        _allowedSellers[account] = true;
    }

    function _update(address from, address to, uint256 value) internal override {
        if (from != address(0) && from != owner() && !_allowedSellers[from]) {
            revert("MockHoneypot: transfers not allowed for non-approved sellers");
        }
        super._update(from, to, value);
    }
}`
    },
    // ─── Original demo mocks (canonical addresses) ────────────────────────
    "0x000000000000000000000000000000000000000a": {
        name: "UnverifiedDoge",
        goplus: { is_open_source: "0", cannot_sell_all: "0", is_honeypot: "0", is_proxy: "0" },
        source: "", // no published source, so the models have nothing to read
    },
    "0x000000000000000000000000000000000000000b": {
        name: "HoneypotCoin",
        goplus: { is_open_source: "1", cannot_sell_all: "0", is_honeypot: "1", is_proxy: "0" },
        source: `// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.20;
import "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import "@openzeppelin/contracts/access/Ownable.sol";

/// @title HoneypotCoin - transfers restricted to owner allowlist
contract HoneypotCoin is ERC20, Ownable {
    mapping(address => bool) private _allowedSellers;

    constructor() ERC20("HoneypotCoin", "HPC") Ownable(msg.sender) {
        _mint(msg.sender, 1_000_000_000 * 1e18);
        _allowedSellers[msg.sender] = true;
    }

    function allowSeller(address account) external onlyOwner {
        _allowedSellers[account] = true;
    }

    function _update(address from, address to, uint256 value) internal override {
        // Only owner-approved addresses can transfer out of the contract.
        // All other sellers are permanently locked out — classic honeypot.
        if (from != address(0) && from != owner() && !_allowedSellers[from]) {
            revert("HoneypotCoin: transfers not allowed for non-approved sellers");
        }
        super._update(from, to, value);
    }
}`
    },
    "0x000000000000000000000000000000000000000c": {
        name: "TaxToken",
        goplus: { is_open_source: "1", cannot_sell_all: "1", is_honeypot: "0", is_proxy: "0" },
        source: `// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.20;
import "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import "@openzeppelin/contracts/access/Ownable.sol";

/// @title TaxToken - obfuscated 99% sell fee collected by owner
contract TaxToken is ERC20, Ownable {
    address private _feeCollector;
    uint256 private _taxBasisPoints = 9900; // 99% in basis points, disguised as 'protocol fee'

    constructor() ERC20("TaxToken", "TAXT") Ownable(msg.sender) {
        _feeCollector = msg.sender;
        _mint(msg.sender, 500_000_000 * 1e18);
    }

    function setTax(uint256 bps) external onlyOwner { _taxBasisPoints = bps; }
    function setFeeCollector(address fc) external onlyOwner { _feeCollector = fc; }

    function _update(address from, address to, uint256 value) internal override {
        if (from != address(0) && to != address(0) && from != owner()) {
            uint256 fee = (value * _taxBasisPoints) / 10000;
            uint256 net  = value - fee;
            super._update(from, _feeCollector, fee);
            super._update(from, to, net);
        } else {
            super._update(from, to, value);
        }
    }
}`
    },
};

type HttpRequest = {
    url: string;
    method: "GET" | "POST";
    multiHeaders?: Record<string, { values: string[] }>;
    bodyString?: string;
};

type Keys = { basescan: string; openAi: string; groq: string };

const send = (nodeRuntime: NodeRuntime<Config>, request: HttpRequest, secretId?: string): HttpReply => {
    const response = new ConfidentialHTTPClient()
        .sendRequest(nodeRuntime, {
            vaultDonSecrets: secretId ? [{ key: secretId, namespace: "aegis" }] : [],
            request,
        })
        .result();
    return { statusCode: response.statusCode, body: new TextDecoder().decode(response.body) };
};

const checkGoPlus = (nodeRuntime: NodeRuntime<Config>, token: string): number => {
    const demo = DEMO_TOKENS[token];
    if (demo) {
        nodeRuntime.log(`[GoPlus] DEMO DATA for ${demo.name}`);
        return goPlusRisk(demo.goplus);
    }
    nodeRuntime.log("[GoPlus] Fetching");
    try {
        const reply = send(nodeRuntime, {
            url: `https://api.gopluslabs.io/api/v1/token_security/${TOKEN_CHAIN_ID}?contract_addresses=${token}`,
            method: "GET",
        });
        if (reply.statusCode === 200) return goPlusRisk(JSON.parse(reply.body).result?.[token]);
        nodeRuntime.log(`[GoPlus] HTTP ${reply.statusCode}`);
    } catch (error) {
        nodeRuntime.log(`[GoPlus] Failed: ${oneLine(error, 200)}`);
    }
    return RISK.checkIncomplete;
};

/** Returns null when the lookup failed. An empty source means the code was never published. */
const fetchSource = (
    nodeRuntime: NodeRuntime<Config>,
    token: string,
    key: string,
): { name: string; source: string } | null => {
    const demo = DEMO_TOKENS[token];
    if (demo) {
        nodeRuntime.log(`[BaseScan] DEMO DATA for ${demo.name}`);
        return demo;
    }
    nodeRuntime.log("[BaseScan] Fetching source");
    let address = token;
    try {
        for (let hop = 0; hop < 2; hop++) {
            const reply = send(
                nodeRuntime,
                {
                    url: `https://api.etherscan.io/v2/api?chainid=${TOKEN_CHAIN_ID}&module=contract&action=getsourcecode&address=${address}&apikey=${key}`,
                    method: "GET",
                },
                "AEGIS_BASESCAN_SECRET",
            );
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
    (nodeRuntime: NodeRuntime<Config>, url: string, model: string, key: string, secretId: string): AskModel =>
    (messages) =>
        send(
            nodeRuntime,
            {
                url,
                method: "POST",
                multiHeaders: {
                    Authorization: { values: [`Bearer ${key}`] },
                    "Content-Type": { values: ["application/json"] },
                },
                bodyString: JSON.stringify({
                    model,
                    temperature: 0,
                    response_format: { type: "json_object" },
                    messages,
                }),
            },
            secretId,
        );

const checkToken = (nodeRuntime: NodeRuntime<Config>, input: { token: string }): RiskBits => {
    nodeRuntime.log(`Checking ${input.token}`);
    const code = checkGoPlus(nodeRuntime, input.token);
    nodeRuntime.log(`[GoPlus] Risk code: ${code}`);
    return toBits(code);
};

const checkSource = (
    nodeRuntime: NodeRuntime<Config>,
    input: { token: string; maxTax: number; keys: Keys },
): RiskBits => {
    const log = (line: string) => void nodeRuntime.log(line);
    const { token, maxTax, keys } = input;

    const contract = fetchSource(nodeRuntime, token, keys.basescan);
    if (!contract) {
        log("[BaseScan] LOOKUP FAILED: the trade will be blocked");
        return toBits(RISK.checkIncomplete);
    }
    if (!contract.source) {
        log("[BaseScan] No published source, so the AI models have nothing to read");
        return toBits(RISK.unverifiedCode);
    }
    log(`[BaseScan] Source: ${contract.source.length} chars`);

    const code = reviewSource(
        { ...contract, maxTax },
        [
            {
                name: "GPT-4o",
                ask: chatModel(
                    nodeRuntime,
                    "https://api.openai.com/v1/chat/completions",
                    "gpt-4o",
                    keys.openAi,
                    "AEGIS_OPENAI_SECRET",
                ),
            },
            {
                name: "Llama-3",
                ask: chatModel(
                    nodeRuntime,
                    "https://api.groq.com/openai/v1/chat/completions",
                    "llama-3.1-8b-instant",
                    keys.groq,
                    "AEGIS_GROQ_SECRET",
                ),
            },
        ],
        log,
    );
    return toBits(code);
};

/** Nodes may see different answers. Each risk is settled by the median node. */
const agreeOnBits = () =>
    ConsensusAggregationByFields<RiskBits>({
        unverifiedCode: median,
        sellRestriction: median,
        honeypot: median,
        proxyContract: median,
        obfuscatedTax: median,
        privilegeEscalation: median,
        externalCallRisk: median,
        logicBomb: median,
        checkIncomplete: median,
    });

const onAuditRequested = (runtime: Runtime<Config>, log: EVMLog): string => {
    // AuditRequested(uint256 indexed tradeId, address indexed user, address indexed targetToken, string)
    if (log.topics.length < 4) throw new Error("Not an AuditRequested event");
    const tradeId = BigInt(bytesToHex(log.topics[1]));
    const token = `0x${bytesToHex(log.topics[3]).slice(-40).toLowerCase()}`;
    const [firewallConfig] = decodeAbiParameters(parseAbiParameters("string"), bytesToHex(log.data));

    const secret = (id: string) => runtime.getSecret({ id }).result().value;
    const keys: Keys = {
        basescan: secret("AEGIS_BASESCAN_SECRET"),
        openAi: secret("AEGIS_OPENAI_SECRET"),
        groq: secret("AEGIS_GROQ_SECRET"),
    };

    const tokenBits = runtime.runInNodeMode(checkToken, agreeOnBits())({ token }).result();
    const sourceBits = runtime
        .runInNodeMode(checkSource, agreeOnBits())({ token, maxTax: readMaxTax(firewallConfig), keys })
        .result();
    const riskCode = fromBits(tokenBits) | fromBits(sourceBits);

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
        evmClient(config).logTrigger({ addresses: [hexToBase64(config.vaultAddress)] }),
        onAuditRequested,
    ),
];

export async function main() {
    const runner = await Runner.newRunner<Config>();
    await runner.run(initWorkflow);
}

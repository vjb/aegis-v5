/**
 * Shared session key utilities for ERC-7579 SmartSessions on a Safe.
 *
 * Owner setup (`setup_session.ts`) uses `createOwnerSessionClients` with `PRIVATE_KEY` to deploy
 * the Safe and set its allowance on `AegisModule`. Agent scripts (`request_audit.ts`,
 * `trigger_swap.ts`) use `createAgentSessionClients` with `AGENT_PRIVATE_KEY` only.
 */
import {
    concat,
    createPublicClient,
    createWalletClient,
    encodeFunctionData,
    getAddress,
    http,
    pad,
    parseAbi,
    toBytes,
    toHex,
    type Address,
    type Hex,
    type Transport,
} from "viem";
import { baseSepolia } from "viem/chains";
import { privateKeyToAccount, toAccount, type LocalAccount } from "viem/accounts";
import { createSmartAccountClient } from "permissionless";
import { toSafeSmartAccount } from "permissionless/accounts";
import { createPimlicoClient } from "permissionless/clients/pimlico";
import { erc7579Actions } from "permissionless/actions/erc7579";
import {
    entryPoint07Address,
    getUserOperationHash,
} from "viem/account-abstraction";
import { getAccountNonce } from "permissionless/actions";
import {
    encodeSmartSessionSignature,
    encodeValidationData,
    encodeValidatorNonce,
    getAccount,
    getOwnableValidator,
    getOwnableValidatorMockSignature,
    getPermissionId,
    getSmartSessionsValidator,
    getSudoPolicy,
    OWNABLE_VALIDATOR_ADDRESS,
    RHINESTONE_ATTESTER_ADDRESS,
    SmartSessionMode,
    type Session,
} from "@rhinestone/module-sdk";
import * as dotenv from "dotenv";

dotenv.config();

const RPC_URL = process.env.BASE_SEPOLIA_RPC_URL || "https://sepolia.base.org";
const PIMLICO_API_KEY = process.env.PIMLICO_API_KEY || "";
const PIMLICO_URL = `https://api.pimlico.io/v2/84532/rpc?apikey=${PIMLICO_API_KEY}`;
const ENTRYPOINT_V07 = entryPoint07Address as Address;
const SAFE_4337_MODULE = "0x7579EE8307284F293B1927136486880611F20002" as Address;
const ERC7579_LAUNCHPAD = "0x7579011aB74c46090561ea277Ba79D510c6C00ff" as Address;

const SESSION_SAFE_SALT = BigInt("7579000002");

const SELECTOR_REQUEST_AUDIT = "0xe34eac65" as Hex; // requestAudit(address)
const SELECTOR_TRIGGER_SWAP = "0x684bceb0" as Hex;  // triggerSwap(address,uint256,uint256)

const MODULE_READ_ABI = parseAbi([
    "function owner() view returns (address)",
    "function agentAllowances(address agent) view returns (uint256)",
]);

export function normalizeHexKey(raw: string): Hex {
    return (raw.startsWith("0x") ? raw : `0x${raw}`) as Hex;
}

/**
 * Build the session definition for an agent.
 * Permits: requestAudit + triggerSwap on AegisModule.
 */
export function buildSession(agentAddress: Address, moduleAddress: Address): Session {
    return {
        sessionValidator: OWNABLE_VALIDATOR_ADDRESS,
        sessionValidatorInitData: encodeValidationData({
            threshold: 1,
            owners: [getAddress(agentAddress)],
        }),
        salt: toHex(toBytes("0", { size: 32 })),
        userOpPolicies: [getSudoPolicy()],
        erc7739Policies: { allowedERC7739Content: [], erc1271Policies: [] },
        actions: [
            {
                actionTarget: getAddress(moduleAddress),
                actionTargetSelector: SELECTOR_REQUEST_AUDIT,
                actionPolicies: [getSudoPolicy()],
            },
            {
                actionTarget: getAddress(moduleAddress),
                actionTargetSelector: SELECTOR_TRIGGER_SWAP,
                actionPolicies: [getSudoPolicy()],
            },
        ],
        chainId: BigInt(baseSepolia.id),
        permitERC4337Paymaster: true,
    };
}

export function requireSafeDeployed(safeAddress: Address, code: Hex | undefined): void {
    if (!code || code === "0x") {
        throw new Error(
            `Safe ${safeAddress} is not deployed yet. Ask the owner to run: node scripts/setup_session.ts`,
        );
    }
}

export function requireAgentBudget(allowance: bigint, needed: bigint): void {
    if (allowance <= 0n) {
        throw new Error(
            "This Safe has no active budget on AegisModule. Ask the owner to run: node scripts/setup_session.ts",
        );
    }
    if (allowance < needed) {
        throw new Error(
            `Remaining budget is ${allowance} wei, below the ${needed} wei needed. Ask the owner to raise the budget with scripts/setup_session.ts or the dashboard.`,
        );
    }
}

type BaseSepoliaPublicClient = ReturnType<typeof makePublicClient>;
const makePublicClient = (transport: Transport = http(RPC_URL)) =>
    createPublicClient({ chain: baseSepolia, transport });

async function buildSessionSafe(
    publicClient: BaseSepoliaPublicClient,
    ownerAccount: LocalAccount,
    agentAddress: Address,
    moduleAddress: Address,
    knownSafeAddress?: Address,
) {
    const ownableValidator = getOwnableValidator({
        owners: [ownerAccount.address],
        threshold: 1,
    });
    const session = buildSession(agentAddress, moduleAddress);
    const smartSessions = getSmartSessionsValidator({ sessions: [session] });

    const safeAccount = await toSafeSmartAccount({
        client: publicClient,
        owners: [ownerAccount],
        address: knownSafeAddress,
        version: "1.4.1",
        entryPoint: { address: ENTRYPOINT_V07, version: "0.7" },
        safe4337ModuleAddress: SAFE_4337_MODULE,
        erc7579LaunchpadAddress: ERC7579_LAUNCHPAD,
        attesters: [RHINESTONE_ATTESTER_ADDRESS],
        attestersThreshold: 1,
        saltNonce: SESSION_SAFE_SALT,
        validators: [
            { address: ownableValidator.address, context: ownableValidator.initData },
            { address: smartSessions.address, context: smartSessions.initData! },
        ],
    });
    return { safeAccount, session, smartSessions };
}

/**
 * Owner-only clients for deploying the Safe with SmartSessions and setting its budget.
 */
export async function createOwnerSessionClients(
    ownerPk: Hex,
    agentAddress: Address,
    moduleAddress: Address,
    options: { transport?: Transport } = {},
) {
    const owner = privateKeyToAccount(ownerPk);
    const publicClient = makePublicClient(options.transport);
    const walletClient = createWalletClient({ account: owner, chain: baseSepolia, transport: http(RPC_URL) });

    const pimlicoClient = createPimlicoClient({
        chain: baseSepolia,
        transport: http(PIMLICO_URL),
        entryPoint: { address: ENTRYPOINT_V07, version: "0.7" },
    });

    const { safeAccount, session, smartSessions } = await buildSessionSafe(
        publicClient,
        owner,
        getAddress(agentAddress),
        getAddress(moduleAddress),
    );

    const smartAccountClient = createSmartAccountClient({
        account: safeAccount,
        chain: baseSepolia,
        bundlerTransport: http(PIMLICO_URL),
        paymaster: pimlicoClient,
        userOperation: {
            estimateFeesPerGas: async () => (await pimlicoClient.getUserOperationGasPrice()).fast,
        },
    }).extend(erc7579Actions());

    return {
        owner,
        publicClient,
        walletClient,
        pimlicoClient,
        safeAccount,
        smartAccountClient,
        session,
        smartSessions,
    };
}

function readOnlyOwnerAccount(ownerAddress: Address): LocalAccount {
    const forbidden = async (): Promise<never> => {
        throw new Error("The owner's private key is not available to agent scripts");
    };
    return toAccount({
        address: getAddress(ownerAddress),
        signMessage: forbidden,
        signTransaction: forbidden,
        signTypedData: forbidden,
    });
}

/**
 * Agent-only clients for signing UserOps with a session key. Never uses the owner's private key.
 */
export async function createAgentSessionClients(
    agentPk: Hex,
    moduleAddress: Address,
    options: { safeAddress?: Address; ownerAddress?: Address; transport?: Transport } = {},
) {
    const agent = privateKeyToAccount(agentPk);
    const module = getAddress(moduleAddress);
    const publicClient = makePublicClient(options.transport);

    const pimlicoClient = createPimlicoClient({
        chain: baseSepolia,
        transport: http(PIMLICO_URL),
        entryPoint: { address: ENTRYPOINT_V07, version: "0.7" },
    });

    const configuredSafe = options.safeAddress
        ? getAddress(options.safeAddress)
        : process.env.SESSION_SAFE_ADDRESS
          ? getAddress(process.env.SESSION_SAFE_ADDRESS)
          : undefined;

    let safeAddress: Address;
    const session = buildSession(agent.address, module);
    const smartSessions = getSmartSessionsValidator({ sessions: [session] });

    if (configuredSafe) {
        safeAddress = configuredSafe;
    } else {
        const ownerAddress =
            options.ownerAddress ??
            (await publicClient.readContract({
                address: module,
                abi: MODULE_READ_ABI,
                functionName: "owner",
            }));
        const { safeAccount } = await buildSessionSafe(
            publicClient,
            readOnlyOwnerAccount(ownerAddress),
            agent.address,
            module,
        );
        safeAddress = safeAccount.address;
    }

    return {
        agent,
        publicClient,
        pimlicoClient,
        safeAddress,
        session,
        smartSessions,
    };
}

export async function readSafeState(
    publicClient: BaseSepoliaPublicClient,
    moduleAddress: Address,
    safeAddress: Address,
) {
    const [code, allowance] = await Promise.all([
        publicClient.getCode({ address: safeAddress }),
        publicClient.readContract({
            address: moduleAddress,
            abi: MODULE_READ_ABI,
            functionName: "agentAllowances",
            args: [safeAddress],
        }),
    ]);
    return { code, allowance };
}

/**
 * Send a UserOp signed by the agent's session key.
 */
export async function sendSessionKeyUserOp(
    callData: Hex,
    target: Address,
    clients: Pick<
        Awaited<ReturnType<typeof createAgentSessionClients>>,
        "agent" | "publicClient" | "pimlicoClient" | "safeAddress" | "session" | "smartSessions"
    >,
): Promise<string> {
    const { agent, publicClient, pimlicoClient, safeAddress, session, smartSessions } = clients;

    const permissionId = getPermissionId({ session });

    const nonce = await getAccountNonce(publicClient, {
        address: safeAddress,
        entryPointAddress: entryPoint07Address,
        key: encodeValidatorNonce({
            account: getAccount({ address: safeAddress, type: "safe" }),
            validator: smartSessions,
        }),
    });

    const sessionDetails = {
        mode: SmartSessionMode.USE as any,
        permissionId,
        signature: getOwnableValidatorMockSignature({ threshold: 1 }),
    };

    const execMode = pad("0x00", { size: 32 }) as Hex;
    const executionCalldata = concat([
        target as Hex,
        pad("0x00", { size: 32 }) as Hex,
        callData,
    ]);

    const safeCallData = encodeFunctionData({
        abi: [{
            name: "execute", type: "function",
            inputs: [{ name: "mode", type: "bytes32" }, { name: "executionCalldata", type: "bytes" }],
            outputs: [], stateMutability: "payable",
        }],
        functionName: "execute",
        args: [execMode, executionCalldata],
    });

    const gasPrices = await pimlicoClient.getUserOperationGasPrice();

    const userOperation: any = {
        sender: safeAddress,
        nonce,
        callData: safeCallData,
        callGasLimit: 200000n,
        verificationGasLimit: 500000n,
        preVerificationGas: 100000n,
        maxFeePerGas: gasPrices.fast.maxFeePerGas,
        maxPriorityFeePerGas: gasPrices.fast.maxPriorityFeePerGas,
        signature: encodeSmartSessionSignature(sessionDetails),
    };

    const sponsorResult = await pimlicoClient.request({
        method: "pm_sponsorUserOperation" as any,
        params: [{
            sender: userOperation.sender,
            nonce: toHex(userOperation.nonce),
            callData: userOperation.callData,
            callGasLimit: toHex(userOperation.callGasLimit),
            verificationGasLimit: toHex(userOperation.verificationGasLimit),
            preVerificationGas: toHex(userOperation.preVerificationGas),
            maxFeePerGas: toHex(userOperation.maxFeePerGas),
            maxPriorityFeePerGas: toHex(userOperation.maxPriorityFeePerGas),
            signature: userOperation.signature,
        }, entryPoint07Address],
    }) as any;

    userOperation.paymaster = sponsorResult.paymaster;
    userOperation.paymasterData = sponsorResult.paymasterData;
    userOperation.paymasterVerificationGasLimit = BigInt(sponsorResult.paymasterVerificationGasLimit || "0x10000");
    userOperation.paymasterPostOpGasLimit = BigInt(sponsorResult.paymasterPostOpGasLimit || "0x10000");
    if (sponsorResult.callGasLimit) userOperation.callGasLimit = BigInt(sponsorResult.callGasLimit);
    if (sponsorResult.verificationGasLimit) userOperation.verificationGasLimit = BigInt(sponsorResult.verificationGasLimit);
    if (sponsorResult.preVerificationGas) userOperation.preVerificationGas = BigInt(sponsorResult.preVerificationGas);

    const userOpHashToSign = getUserOperationHash({
        chainId: baseSepolia.id,
        entryPointAddress: entryPoint07Address,
        entryPointVersion: "0.7",
        userOperation,
    });

    sessionDetails.signature = await agent.signMessage({
        message: { raw: userOpHashToSign },
    });
    userOperation.signature = encodeSmartSessionSignature(sessionDetails);

    const bundlerClient = createPublicClient({
        chain: baseSepolia,
        transport: http(PIMLICO_URL),
    });

    const userOpHash = await bundlerClient.request({
        method: "eth_sendUserOperation" as any,
        params: [{
            sender: userOperation.sender,
            nonce: toHex(userOperation.nonce),
            callData: userOperation.callData,
            callGasLimit: toHex(userOperation.callGasLimit),
            verificationGasLimit: toHex(userOperation.verificationGasLimit),
            preVerificationGas: toHex(userOperation.preVerificationGas),
            maxFeePerGas: toHex(userOperation.maxFeePerGas),
            maxPriorityFeePerGas: toHex(userOperation.maxPriorityFeePerGas),
            signature: userOperation.signature,
            paymaster: userOperation.paymaster,
            paymasterData: userOperation.paymasterData,
            paymasterVerificationGasLimit: toHex(userOperation.paymasterVerificationGasLimit),
            paymasterPostOpGasLimit: toHex(userOperation.paymasterPostOpGasLimit),
        }, entryPoint07Address],
    }) as Hex;

    const receipt = await pimlicoClient.waitForUserOperationReceipt({ hash: userOpHash });
    return receipt.receipt.transactionHash;
}

export { ENTRYPOINT_V07, RPC_URL, PIMLICO_URL, SESSION_SAFE_SALT };

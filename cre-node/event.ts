/** Decodes AegisModule's AuditRequested log and refuses every other event. */
import { decodeAbiParameters, parseAbiParameters, toEventSelector, type Hex } from "viem";

export const AUDIT_REQUESTED_EVENT = "AuditRequested(uint256,address,address,string)";
export const AUDIT_REQUESTED_TOPIC: Hex = toEventSelector(AUDIT_REQUESTED_EVENT);

const TOPIC_WORD = /^0x[0-9a-f]{64}$/i;

export function decodeAuditRequested(log: { topics: readonly Hex[]; data: Hex }): {
    tradeId: bigint;
    user: `0x${string}`;
    token: `0x${string}`;
    firewallConfig: string;
} {
    if (log.topics.length !== 4 || log.topics[0].toLowerCase() !== AUDIT_REQUESTED_TOPIC) {
        throw new Error("Not an AuditRequested event");
    }
    const [, rawTradeId, rawUser, rawToken] = log.topics;
    if (!TOPIC_WORD.test(rawTradeId) || !TOPIC_WORD.test(rawUser) || !TOPIC_WORD.test(rawToken)) {
        throw new Error("Malformed AuditRequested topics");
    }
    const [firewallConfig] = decodeAbiParameters(parseAbiParameters("string"), log.data);
    return {
        tradeId: BigInt(rawTradeId),
        user: `0x${rawUser.slice(-40).toLowerCase()}`,
        token: `0x${rawToken.slice(-40).toLowerCase()}`,
        firewallConfig,
    };
}

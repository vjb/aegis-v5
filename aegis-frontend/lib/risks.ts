/** Names of the risk bits, in order. They match RISK in cre-node/risk.ts. */
export const RISK_BITS = [
    { name: 'Unverified code', source: 'GoPlus', about: 'The source code is not published. Closed-source or unlisted tokens still block if GoPlus omits honeypot or sell answers.' },
    { name: 'Sell restriction', source: 'GoPlus', about: 'Holders cannot sell everything, or can be blacklisted.' },
    { name: 'Honeypot', source: 'GoPlus', about: 'The token can be bought but not sold.' },
    { name: 'Proxy contract', source: 'GoPlus', about: 'The owner can replace the code later.' },
    { name: 'Hidden tax', source: 'AI', about: 'Transfers take a fee that is not clearly named.' },
    { name: 'Owner control', source: 'AI', about: 'The owner can drain, mint, freeze or choose who sells.' },
    { name: 'Unsafe external call', source: 'AI', about: 'Transfers call an address that a user controls.' },
    { name: 'Logic bomb', source: 'AI', about: 'A later time or block turns the token against holders.' },
    { name: 'Check not finished', source: 'Both', about: 'Part of the check failed. This always blocks.' },
] as const;

/** The contract always blocks on this bit, whatever the mask says. */
export const CHECK_NOT_FINISHED = 8;

export function riskNames(code: number): string[] {
    return RISK_BITS.filter((_, bit) => code & (1 << bit)).map((risk) => risk.name);
}

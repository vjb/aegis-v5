export type Token = {
    symbol: string;
    address: `0x${string}`;
    /** The checker uses sample source code and GoPlus answers from its own file for this token. */
    sample?: true;
};

/** The live tokens are Base mainnet addresses. */
export const TOKENS: Token[] = [
    { symbol: 'MockBRETT', address: '0x46d40e0aBdA0814bb0CB323B2Bb85a129d00B0AC', sample: true },
    { symbol: 'MockHoneypot', address: '0xf672c8fc888b98db5c9662d26e657417a3c453b5', sample: true },
    { symbol: 'UnverifiedDoge', address: '0x000000000000000000000000000000000000000a', sample: true },
    { symbol: 'HoneypotCoin', address: '0x000000000000000000000000000000000000000b', sample: true },
    { symbol: 'TaxToken', address: '0x000000000000000000000000000000000000000c', sample: true },
    { symbol: 'WETH', address: '0x4200000000000000000000000000000000000006' },
    { symbol: 'BRETT', address: '0x532f27101965dd16442e59d40670faf5ebb142e4' },
    { symbol: 'TOSHI', address: '0xAC1Bd2486aAf3B5C0fc3Fd868558b082a531B2B4' },
    { symbol: 'DEGEN', address: '0x4ed4E862860beD51a9570b96d89aF5E1B0EfEfed' },
];

export const findToken = (symbol: string): Token | undefined =>
    TOKENS.find((token) => token.symbol.toLowerCase() === symbol.trim().toLowerCase());

export const tokenName = (address: string): string =>
    TOKENS.find((token) => token.address.toLowerCase() === address.toLowerCase())?.symbol ??
    `${address.slice(0, 8)}…`;

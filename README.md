# Aegis

Aegis gives an AI trading agent a spending limit, and refuses each trade until the token has been checked.

It is listed under [Top 12 Projects](https://chain.link/hackathon/winners/aegis-protocol-v5) in Chainlink's 2026 Convergence hackathon. The code has been reworked since then.

<img src="docs/demo.svg" alt="Recording of the demo. A plain token may be traded once. Three other cases are blocked: a trap only one AI model spots, a check where one model is down, and source code too long to send." width="780">

## Try it

You need [Node](https://nodejs.org) 22.18 or newer. There is nothing to install, and no key is used.

```sh
git clone https://github.com/vjb/aegis-v5.git
cd aegis-v5
node scripts/demo.ts
```

It finishes in under a second. The checker looks at four made-up cases: one passes, and three are blocked. The token safety facts and AI answers in this demo are written samples, so it shows what Aegis does with an answer, not how good the answers are.

## How it works

An AI agent with a wallet can be tricked into buying a token that can never be sold. Aegis puts a smart contract between the agent and the money.

```mermaid
sequenceDiagram
    participant A as AI agent
    participant C as Contract
    participant K as Checker
    participant G as GoPlus
    participant M as Two AI models
    A->>C: Check this token
    C->>K: Request 7, for this agent and token
    K->>G: Is it a known trap?
    G-->>K: Token facts
    K->>M: Read the source code
    M-->>K: Two separate answers
    K-->>C: Risk code, passed on by the owner
    alt No blocked risk
        A->>C: Trade
        Note over C: Within budget? Take it from the budget
        C-->>A: One simulated trade
    else Any blocked risk, or a check failed
        A->>C: Trade
        C-->>A: Refused
    end
```

[GoPlus](https://gopluslabs.io) is a token safety service. Two AI models (GPT-4o and Llama-3) read the token's source code separately, and either one can block the trade. If a service is down, an answer can't be read or the code is too long to send whole, the trade is blocked too.

An approval is good for one agent, one token and one trade. The owner chooses which risks matter, but can't switch off the rule that an unfinished check blocks.

The checker is a [Chainlink CRE](https://docs.chain.link/cre) workflow. There is also a small dashboard for watching checks, setting budgets and changing the rules.

## What's real and what's simulated

The contract's rules and the checker's decisions are real code. With keys, the checker calls GoPlus, Etherscan and both AI models for real. The trades are simulated: the budget goes down, but nothing is bought. The Chainlink workflow has only been run in Chainlink's simulator, and the owner passes its result to the contract.

## Tests

With [pnpm](https://pnpm.io) and [Foundry](https://getfoundry.sh) installed:

```sh
pnpm install && pnpm test
```

The tests use stand-ins for the AI models, GoPlus and the blockchain, so they need no keys.

## Limits

- **This is a test network project.** It has had no outside security review. Don't put real money in it.
- **The contract holds the trading funds.** They don't stay in your own wallet, and the owner can withdraw them.
- **The owner is trusted.** The owner passes on the checker's result and could pass on a false one.
- **Agents that share one Safe smart-contract wallet share one budget.** The contract sees the Safe's address, not the agent behind it. Give each agent its own Safe.
- **Long contracts are refused.** The limit is 15,000 characters, and many real tokens are longer.
- **AI models make mistakes.** Two of them can still both miss a trap.
- **The dashboard has no login** and signs with the owner's key. Run it only on your own computer.
- **The contract deployed in March 2026 is older code.** To use this version, deploy your own.

## More

[Proof for the claims here](docs/PROOF.md) · [Running it with your own keys](docs/SETUP.md) · [Lessons learned](LESSONS.md) · [Guide for coding agents](AGENTS.md) · [Agent skill](.claude/skills/add-risk-check/SKILL.md)

## Credits and licence

Built by vjb with help from Claude, Gemini and Google Antigravity. It uses Chainlink CRE, GoPlus, viem, permissionless, Rhinestone's module SDK, Foundry and Next.js.

[MIT](LICENSE)

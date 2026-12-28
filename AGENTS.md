# Guide for coding agents

Aegis is a smart contract that limits what a trading agent may spend, plus a checker that rates tokens and a local dashboard. Read [README.md](README.md) first.

## Where things are

| Path | What it holds |
| --- | --- |
| `src/AegisModule.sol` | Budgets, approvals and the risk mask |
| `cre-node/risk.ts` | Every decision the checker makes, with no network code |
| `cre-node/aegis-oracle.ts` | The Chainlink CRE workflow: network calls only |
| `cre-node/sample-tokens.ts` | Made-up tokens for demos |
| `aegis-frontend/lib/audit.ts` | One check from request to result, with the chain and checker passed in |
| `aegis-frontend/app/` | The dashboard and its API routes |
| `scripts/` | The offline demo, and session key transactions |
| `test/` | Foundry tests (`.sol`) and Node tests (`.ts`) |
| `docs/sample_output/`, `docs/results/` | Saved output of real runs |
| `.claude/skills/add-risk-check/SKILL.md` | Procedure for adding a fail-closed GoPlus or AI risk check |

## Commands

```sh
pnpm install
pnpm test:contracts   # Foundry
pnpm test:node        # checker, dashboard and session tests
pnpm typecheck
pnpm lint
node scripts/demo.ts  # offline demo
```

In `aegis-frontend/`: `npm ci`, then `npm run lint`, `npm run typecheck` and `npm run build`.
In `cre-node/`: `bun install --ignore-scripts`, then `bun run typecheck`.

## Rules that must not be broken

- A check that fails, in any way, blocks the trade. Never turn a missing answer into a zero.
- Without one clear result from the checker, write nothing to the chain.
- Never show sample data in place of a failed read. Label sample data as sample data.
- An approval belongs to one agent, one token and one request, and is used up by one trade.
- `onReport` accepts only Chainlink's forwarder, and only the trusted workflow.
- `onInstall` must not change the owner. Anyone can call it.
- Token code and AI answers are untrusted. Send token code only between the markers, build request bodies with `templateSafeJson`, and log their text only through `oneLine`.
- Never edit files in `docs/sample_output/` or `docs/results/`. They are records.

## Making a change

1. Put decisions in `risk.ts`, `audit.ts` or the contract, where they can be tested without a network.
2. Add a test that fails without the change.
3. The risk bits are listed in `cre-node/risk.ts` and named in `aegis-frontend/lib/risks.ts`. Change both; follow [`.claude/skills/add-risk-check/SKILL.md`](.claude/skills/add-risk-check/SKILL.md).
4. A new event or function signature also has to change in `aegis-frontend/lib/module.ts`, and in `scripts/` if a session key uses it.
5. Don't deploy, send transactions or call paid services unless you were asked to.

# Proof

Each claim, what backs it, and how to check it yourself. Tests marked "stand-ins" replace the AI models, GoPlus, Docker or the blockchain, so they prove Aegis's own rules and nothing about those services.

| Claim | Evidence | Check it |
| --- | --- | --- |
| Listed under "Top 12 Projects" in the Convergence hackathon | [Chainlink's winners page](https://chain.link/hackathon/winners/aegis-protocol-v5) | Open the page |
| The demo needs no keys and takes under a second | [`scripts/demo.ts`](../scripts/demo.ts) calls the same code as the checker, with written answers | `node scripts/demo.ts` |
| Either AI model can block a trade | [`oracle.test.ts`](../test/oracle.test.ts), "one worried model is enough" (stand-ins) | `pnpm test:node` |
| A failed check, an unreadable answer or long source blocks the trade | `oracle.test.ts`, the "blocks when" and "refuses" tests (stand-ins) | `pnpm test:node` |
| Token code can't get at the AI keys through Chainlink's templates | `oracle.test.ts`, "token code can't ask" (stand-ins) | `pnpm test:node` |
| With no result from the checker, nothing is written to the chain | [`audit.test.ts`](../test/audit.test.ts), the "writes nothing when" tests (stand-ins) | `pnpm test:node` |
| The contract enforces budgets | [`AegisModule.t.sol`](../test/AegisModule.t.sol), `test_swap_` tests | `pnpm test:contracts` |
| An approval is for one agent, one token and one trade | `AegisModule.t.sol`, `test_approval_` tests | `pnpm test:contracts` |
| The owner can't accept an unfinished check | `test_riskMask_cannotAcceptAnUnfinishedCheck` | `pnpm test:contracts` |
| Agents sharing one Safe share one budget | `test_limit_agentsSharingOneAccountShareItsBudget`, with a simple stand-in for the Safe | `pnpm test:contracts` |
| The callback has the shape Chainlink calls | `test_onReport_` tests, and [Chainlink's guide](https://docs.chain.link/cre/guides/workflow/using-evm-client/onchain-write/building-consumer-contracts) | `pnpm test:contracts` |

## Test results for this code

Raw output from GitHub, 28 December 2026: [24 contract tests](results/contract-tests-2026-12-28.txt) and [33 checker, dashboard and session tests](results/node-tests-2026-12-28.txt), all passing on commit [`bb5e64f`](https://github.com/vjb/aegis-v5/commit/bb5e64fde168aa6e627626906b952f1097907660) in [this run](https://github.com/vjb/aegis-v5/actions/runs/52228163624). Six more Node tests were added afterwards for `AuditRequested` topic filtering, local dashboard `POST` checks, receipt event-index lookup, and separating owner Safe setup from agent session-key scripts (`pnpm test:node`).

## Saved runs of the older code

These are from March 2026, on the Base Sepolia test network. The contract and the checker have changed since, so they show that the idea ran, not that today's code does.

- [The checker in Chainlink's simulator, 7 March 2026](sample_output/cre_simulation_2026-03-07.txt). Both AI models were called and flagged the sample token `MockHoneypot`. The token's source code and GoPlus answer were samples.
- [A session key asking for a check](sample_output/session_key_2026-03.txt), and [its transaction](https://sepolia.basescan.org/tx/0xe1cae6043ad913f0d949b4551239c3b1de18f959c71fd107b1605256a2d1398d).
- [The contract used in both](https://sepolia.basescan.org/address/0x23EfaEF29EcC0e6CE313F0eEd3d5dA7E0f5Bcd89). It doesn't match the code here.

## Not shown by anything here

- The current contract has not been deployed, and the current checker has not been run with real keys.
- No report has reached a contract from a deployed Chainlink workflow.
- The rebuilt dashboard passes its build and type checks, but has not been tried in a browser.
- How often the AI models are right has not been measured.

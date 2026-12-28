# Lessons

Old code is linked at the last commit before the rework, `6846cf0`.

## A fallback can invent evidence

When the checker was down, the dashboard used [a table of expected scores](https://github.com/vjb/aegis-v5/blob/6846cf0/aegis-frontend/app/api/audit/route.ts), wrote AI comments to match, and recorded the score on chain. Nobody watching could tell it from a real check. Now [no result means nothing is written](aegis-frontend/lib/audit.ts), and [tests](test/audit.test.ts) cover each way the checker can fail.

## "No answer" is not "no risk"

If an AI model returned an error, the [old checker](https://github.com/vjb/aegis-v5/blob/6846cf0/cre-node/aegis-oracle.ts) logged it and left that model's risks at zero. A broken service therefore looked like a safe token. A failed check now has [its own risk bit](cre-node/risk.ts), and the [contract](src/AegisModule.sol) blocks on it whatever the owner's settings are.

## Sample data hid a broken page

The dashboard's event list decoded events wrongly and skipped every error, so it was always empty. It then showed a made-up list instead, and looked fine. The bug was found while removing that list. The page now [shows errors](aegis-frontend/app/components/AuditLogTab.tsx), and [a test](test/audit.test.ts) covers how events are read.

## An approval needs an owner

The [old contract](https://github.com/vjb/aegis-v5/blob/6846cf0/src/AegisModule.sol) stored approvals by token only. One agent could spend an approval that another had asked for. Approvals now belong to one agent, token and request: see the `test_approval_` tests in [AegisModule.t.sol](test/AegisModule.t.sol).

## Check the other side of an interface

The old callback was `onReport(uint256,uint256)`, but Chainlink calls `onReport(bytes,bytes)`, so a real report could never have arrived. Simulation didn't show it. The function now follows [Chainlink's guide](https://docs.chain.link/cre/guides/workflow/using-evm-client/onchain-write/building-consumer-contracts), and a test compares the selector.

## The caller is the account, not the agent

A demo trade left the agent's budget unchanged, because the trade came from a Safe and the contract charged the Safe. Agents that share a Safe share its budget. This is still true, and `test_limit_agentsSharingOneAccountShareItsBudget` records it so that nobody assumes otherwise.

## Switched-off type checks hide real mistakes

The old checker file began with `@ts-nocheck`. With checks back on, the first run failed: confidential requests were being made from a single node's runtime, while [Chainlink's guide](https://docs.chain.link/cre/guides/workflow/using-confidential-http-client/making-requests-ts) uses the workflow's own. Reading that guide turned up a second problem. Chainlink fills in `{{names}}` found in a request body with secrets, so [token code is now escaped](cre-node/risk.ts) before it is sent.

# Running it with your own keys

This uses Base Sepolia, a test network. Use a new wallet that has never held real money.

1. Copy `.env.example` to `.env` and fill it in. Set `PRIVATE_KEY`, `KEYSTONE_FORWARDER` (Chainlink's forwarder address for Base Sepolia, read when deploying below) and keys for Etherscan, OpenAI and Groq, and fund the wallet with some Base Sepolia test ETH.
2. Deploy the contract:

   ```sh
   pnpm install
   forge script script/DeployMocks.s.sol:DeployMocks --rpc-url https://sepolia.base.org --broadcast
   ```

3. Put the new `AegisModule` address in `.env` and in `cre-node/config.json`, and send the contract a little test ETH.
4. Start the checker, then sign in to Chainlink's tool:

   ```sh
   docker compose up --build -d
   docker exec -it aegis-oracle-node cre login
   ```

5. Start the dashboard and open http://127.0.0.1:3000:

   ```sh
   cd aegis-frontend
   npm install
   npm run dev
   ```

6. Pick `MockHoneypot` and press **Check**. Its source code and GoPlus answer are samples from [`sample-tokens.ts`](../cre-node/sample-tokens.ts), but both AI models are called.

The sample tokens work at any deployment, because the checker knows them by address. Every other token is looked up on Base mainnet, since GoPlus has no data for the test network.

## Session keys

An agent can also act through a Safe with a session key, which may call only `requestAudit` and `triggerSwap`. Put a Pimlico key and `AGENT_PRIVATE_KEY` in `.env`. First, as the owner (using `PRIVATE_KEY`), deploy the Safe and give it a 0.05 ETH budget:

```sh
node scripts/setup_session.ts
```

After that, the agent scripts need only `AGENT_PRIVATE_KEY` (not `PRIVATE_KEY`) and stop when the budget runs low instead of refilling it:

```sh
node scripts/request_audit.ts <token address>
node scripts/trigger_swap.ts <token address> <amount in wei> 1
```

The dashboard only runs checks for the owner, so between the two agent commands you run the checker on the first transaction yourself, and pass on the risk code it prints:

```sh
docker exec aegis-oracle-node cre workflow simulate . --target base-sepolia --evm-tx-hash <transaction> --trigger-index 0 --evm-event-index <event index> --non-interactive
cast send <module address> "onReportDirect(uint256,uint256)" <trade id> <risk code> --rpc-url https://sepolia.base.org --interactive
```

`<event index>` is `AuditRequested`'s 0-based position in that transaction's logs (`0` is the first event in the transaction, `1` is the second, and so on; a session-key UserOp emits `EntryPoint` events before `AuditRequested`, so check the transaction's `Logs` tab on BaseScan or `cast receipt <transaction>`). The trade id is the first indexed value of that `AuditRequested` event.

## Delivering results through Chainlink

The contract has the callback that Chainlink's forwarder calls, but it hasn't been used with a deployed workflow. It needs Chainlink's forwarder address when you deploy, and the workflow's id afterwards through `setTrustedWorkflow`. Until that is set, every report from the forwarder is refused.

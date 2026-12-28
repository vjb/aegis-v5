---
name: add-risk-check
description: Add a new GoPlus or AI token-safety risk check end to end across the Chainlink CRE oracle, risk bitmask, dashboard labels, and offline tests while failing closed on missing or malformed answers.
---

# Add a Token Risk Check End to End (Fail-Closed)

Work from the repository root. Keep all pure decision logic in `cre-node/risk.ts` (zero `@chainlink/cre-sdk` imports) so `node scripts/demo.ts` and `test/oracle.test.ts` run offline without keys.

## 1. Allocate the bit without shifting `checkIncomplete`

- Bits `0..7` in `RISK` (`cre-node/risk.ts`) are existing checks; bit `8` (`1 << 8`) is `checkIncomplete`, hardcoded in `src/AegisModule.sol` (`RISK_CHECK_INCOMPLETE = 1 << 8`) and `aegis-frontend/lib/risks.ts` (`CHECK_NOT_FINISHED = 8`).
- `AegisModule.riskMask` is `uint16` (`type(uint16).max` by default, blocking all bits `0..15`), so allocate new configurable checks at bit `9` (`1 << 9`) through `15` (`1 << 15`) without redeploying or changing `CHECK_NOT_FINISHED`.
- Append `{ name, source, about }` at the **exact same bit index** in `RISK_BITS` (`aegis-frontend/lib/risks.ts`). `test/audit.test.ts` enforces `RISK_BITS.length === Object.keys(RISK).length` and `riskNames(code)` indexes by `(1 << bit)`.

## 2. Wire the check fail-closed (`cre-node/risk.ts`)

From `LESSONS.md` (*"No answer is not no risk"* and *"A fallback can invent evidence"*):
- **If adding a GoPlus check (`goPlusRisk`):**
  1. Set `code |= RISK.<newName>` when `data.<field> === "1"`.
  2. Set `code |= RISK.checkIncomplete` when `data.<field> !== "0" && data.<field> !== "1"` (GoPlus omits or nulls unknown fields on unlisted or unverified tokens; missing data must block, never default to `0`).
  3. Add `<field>: "0"` to clean fixtures in `cre-node/sample-tokens.ts` and `test/oracle.test.ts`.
- **If adding an AI source check (`AI_FLAGS`, `buildMessages`, `parseVerdict`):**
  1. Append `'<newName>'` to `AI_FLAGS` and define the exact `true`/`false` criterion in `buildMessages`. `parseVerdict` rejects any reply where any `AI_FLAGS` key is missing or not a real `boolean` (e.g. `"false"`), and `reviewSource` sets `RISK.checkIncomplete` if either GPT-4o or Llama-3 fails.
  2. Keep token code strictly inside `<untrusted_token_code>` in the user message, serialize outbound payloads with `templateSafeJson` (escapes `{{` so token source cannot read Chainlink enclave secrets), and log model strings through `oneLine` (blocks forged `Final Risk Code: 0` log lines).
  3. Add the boolean key to `CLEAN` in `test/oracle.test.ts` and `keys` in `scripts/demo.ts`.

## 3. Prove with a failing-first test, then verify

1. In `test/oracle.test.ts`, add assertions covering:
   - clean input -> `0`;
   - positive risk input -> `RISK.<newName>`;
   - missing, `null`, or string-typed (`"false"`) field -> includes `RISK.checkIncomplete`.
2. Run offline verification:
   ```sh
   node scripts/demo.ts
   pnpm test
   pnpm typecheck
   ```
   Also run `bun run typecheck` in `cre-node/` and `npm run lint && npm run typecheck && npm run build` in `aegis-frontend/` (or verify all 7 jobs on CI).

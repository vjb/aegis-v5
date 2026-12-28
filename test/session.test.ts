/** What an agent's session key may do. This checks the permission we ask for, not the Safe that enforces it. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { toFunctionSelector } from "viem";
import { buildSession } from "../scripts/session.ts";

const agent = "0x1111111111111111111111111111111111111111";
const module = "0x2222222222222222222222222222222222222222";

test("a session key may call two functions, on the module only", () => {
    const { actions } = buildSession(agent, module);
    assert.deepEqual(
        actions.map((action) => [action.actionTarget, action.actionTargetSelector]),
        [
            [module, toFunctionSelector("requestAudit(address)")],
            [module, toFunctionSelector("triggerSwap(address,uint256,uint256)")],
        ],
    );
});

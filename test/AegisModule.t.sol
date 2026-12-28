// SPDX-License-Identifier: MIT
pragma solidity ^0.8.23;

import { Test } from "forge-std/Test.sol";
import { AegisModule } from "src/AegisModule.sol";
import { IERC165, IReceiver } from "src/interfaces/IReceiver.sol";

/// @dev Stand-in for a Safe with session keys: many keys, one address on chain. It is not the real
///      Safe or SmartSessions code.
contract SharedAccount {
    mapping(address key => bool) public isSessionKey;

    constructor(address[] memory keys) {
        for (uint256 i = 0; i < keys.length; i++) {
            isSessionKey[keys[i]] = true;
        }
    }

    function execute(address target, bytes calldata data) external {
        require(isSessionKey[msg.sender], "not a session key");
        (bool ok, bytes memory result) = target.call(data);
        if (!ok) {
            assembly {
                revert(add(result, 32), mload(result))
            }
        }
    }
}

contract AegisModuleTest is Test {
    bytes32 internal constant WORKFLOW_ID = keccak256("aegis workflow");

    AegisModule internal module;
    address internal forwarder = makeAddr("forwarder");
    address internal agent1 = makeAddr("agent1");
    address internal agent2 = makeAddr("agent2");
    address internal stranger = makeAddr("stranger");
    address internal token = makeAddr("token");
    address internal otherToken = makeAddr("otherToken");

    function setUp() public {
        module = new AegisModule(forwarder);
        module.setTrustedWorkflow(WORKFLOW_ID);
        module.subscribeAgent(agent1, 1 ether);
        module.subscribeAgent(agent2, 1 ether);
        vm.deal(address(module), 10 ether);
    }

    receive() external payable { }

    function _request(address agent, address token_) internal returns (uint256 tradeId) {
        vm.prank(agent);
        tradeId = module.requestAudit(token_);
    }

    function _swap(address agent, address token_, uint256 amount) internal {
        vm.prank(agent);
        module.triggerSwap(token_, amount, 1);
    }

    /// @dev 64 bytes, as the production forwarder sends: id, name, owner, report id.
    function _metadata(bytes32 workflowId) internal pure returns (bytes memory) {
        return abi.encodePacked(workflowId, bytes10("aegis"), address(0xA11CE), bytes2(0x0001));
    }

    // ─── Asking ──────────────────────────────────────────────────────────────

    function test_requestAudit_recordsAgentAndToken() public {
        vm.expectEmit(address(module));
        emit AegisModule.AuditRequested(1, agent1, token, '{"maxTax":5}');
        uint256 tradeId = _request(agent1, token);

        (address agent, address requested) = module.tradeRequests(tradeId);
        assertEq(agent, agent1);
        assertEq(requested, token);
    }

    function test_requestAudit_refusesStranger() public {
        vm.prank(stranger);
        vm.expectRevert(AegisModule.NotAuthorized.selector);
        module.requestAudit(token);
    }

    // ─── Budget ──────────────────────────────────────────────────────────────

    function test_swap_spendsBudgetAndUsesUpApproval() public {
        uint256 id = _request(agent1, token);
        module.onReportDirect(id, 0);

        vm.expectEmit(address(module));
        emit AegisModule.SwapSimulated(id, agent1, token, 0.4 ether, 400 ether);
        _swap(agent1, token, 0.4 ether);

        assertEq(module.agentAllowances(agent1), 0.6 ether);
        vm.prank(agent1);
        vm.expectRevert(AegisModule.TokenNotCleared.selector);
        module.triggerSwap(token, 0.1 ether, 1);
    }

    function test_swap_refusesOverBudget() public {
        module.onReportDirect(_request(agent1, token), 0);
        vm.prank(agent1);
        vm.expectRevert(AegisModule.InsufficientBudget.selector);
        module.triggerSwap(token, 1 ether + 1, 1);
    }

    function test_swap_refusesZeroMinimumAndEmptyTreasury() public {
        module.onReportDirect(_request(agent1, token), 0);
        vm.prank(agent1);
        vm.expectRevert(AegisModule.ZeroSlippageNotAllowed.selector);
        module.triggerSwap(token, 0.1 ether, 0);

        module.withdrawETH(10 ether);
        vm.prank(agent1);
        vm.expectRevert(AegisModule.InsufficientTreasury.selector);
        module.triggerSwap(token, 0.1 ether, 1);
    }

    function test_revokedAgentCannotAskOrTrade() public {
        module.onReportDirect(_request(agent1, token), 0);
        module.revokeAgent(agent1);

        vm.startPrank(agent1);
        vm.expectRevert(AegisModule.NotAuthorized.selector);
        module.triggerSwap(token, 0, 1);
        vm.expectRevert(AegisModule.NotAuthorized.selector);
        module.requestAudit(token);
    }

    /// @dev Documents a limit: the contract sees the shared account, not the key behind it.
    function test_limit_agentsSharingOneAccountShareItsBudget() public {
        address[] memory keys = new address[](2);
        keys[0] = agent1;
        keys[1] = agent2;
        SharedAccount account = new SharedAccount(keys);
        module.subscribeAgent(address(account), 1 ether);

        for (uint256 i = 0; i < keys.length; i++) {
            uint256 id = module.nextTradeId();
            vm.prank(keys[i]);
            account.execute(address(module), abi.encodeCall(module.requestAudit, (token)));
            module.onReportDirect(id, 0);
            vm.prank(keys[i]);
            account.execute(
                address(module), abi.encodeCall(module.triggerSwap, (token, 0.3 ether, 1))
            );
        }

        assertEq(module.agentAllowances(agent1), 1 ether, "the key's own budget is untouched");
        assertEq(module.agentAllowances(agent2), 1 ether, "the key's own budget is untouched");
        assertEq(module.agentAllowances(address(account)), 0.4 ether, "the account paid for both");
    }

    // ─── Approval belongs to one agent, token and trade ──────────────────────

    function test_approval_cannotBeUsedByAnotherAgent() public {
        module.onReportDirect(_request(agent1, token), 0);
        assertFalse(module.isApproved(agent2, token));

        vm.prank(agent2);
        vm.expectRevert(AegisModule.TokenNotCleared.selector);
        module.triggerSwap(token, 0.1 ether, 1);

        _swap(agent1, token, 0.1 ether); // agent1's approval is still there
    }

    function test_approval_cannotBeUsedForAnotherToken() public {
        module.onReportDirect(_request(agent1, token), 0);
        vm.prank(agent1);
        vm.expectRevert(AegisModule.TokenNotCleared.selector);
        module.triggerSwap(otherToken, 0.1 ether, 1);
    }

    function test_approval_newRequestCancelsOldApproval() public {
        module.onReportDirect(_request(agent1, token), 0);
        uint256 second = _request(agent1, token);
        assertFalse(module.isApproved(agent1, token));

        module.onReportDirect(second, 4);
        assertFalse(module.isApproved(agent1, token));
    }

    function test_approval_lateReportForOldRequestDoesNotClear() public {
        uint256 first = _request(agent1, token);
        uint256 second = _request(agent1, token);
        module.onReportDirect(second, 4);
        module.onReportDirect(first, 0);
        assertFalse(module.isApproved(agent1, token));
    }

    // ─── Risk mask ───────────────────────────────────────────────────────────

    function test_riskMask_blocksEveryBitByDefault() public {
        for (uint256 bit = 0; bit < 16; bit++) {
            module.onReportDirect(_request(agent1, token), 1 << bit);
            assertFalse(module.isApproved(agent1, token));
        }
    }

    function test_riskMask_ownerCanAcceptOneRisk() public {
        module.setRiskMask(type(uint16).max ^ 8);
        module.onReportDirect(_request(agent1, token), 8);
        assertTrue(module.isApproved(agent1, token));

        module.onReportDirect(_request(agent1, token), 8 | 4);
        assertFalse(module.isApproved(agent1, token));
    }

    function test_riskMask_cannotAcceptAnUnfinishedCheck() public {
        module.setRiskMask(0);
        module.onReportDirect(_request(agent1, token), module.RISK_CHECK_INCOMPLETE());
        assertFalse(module.isApproved(agent1, token));
    }

    function test_riskMask_codeAbove16BitsIsRefused() public {
        module.setRiskMask(0);
        module.onReportDirect(_request(agent1, token), 1 << 16);
        assertFalse(module.isApproved(agent1, token));
    }

    // ─── Chainlink callback ──────────────────────────────────────────────────

    function test_onReport_readsTheSecondArgument() public {
        uint256 id = _request(agent1, token);
        vm.prank(forwarder);
        module.onReport(_metadata(WORKFLOW_ID), abi.encode(id, uint256(0)));
        assertTrue(module.isApproved(agent1, token));
    }

    function test_onReport_selectorMatchesChainlink() public view {
        assertEq(module.onReport.selector, bytes4(keccak256("onReport(bytes,bytes)")));
        assertTrue(module.supportsInterface(type(IReceiver).interfaceId));
        assertTrue(module.supportsInterface(type(IERC165).interfaceId));
        assertFalse(module.supportsInterface(0xffffffff));
    }

    function test_onReport_refusesOtherCallers() public {
        uint256 id = _request(agent1, token);
        vm.expectRevert(AegisModule.NotKeystoneForwarder.selector);
        module.onReport(_metadata(WORKFLOW_ID), abi.encode(id, uint256(0)));
    }

    function test_onReport_refusesAnotherWorkflow() public {
        uint256 id = _request(agent1, token);
        vm.startPrank(forwarder);
        vm.expectRevert(AegisModule.UntrustedWorkflow.selector);
        module.onReport(_metadata(keccak256("someone else")), abi.encode(id, uint256(0)));
        vm.expectRevert(AegisModule.UntrustedWorkflow.selector);
        module.onReport("", abi.encode(id, uint256(0)));
    }

    function test_onReport_refusesEverythingUntilAWorkflowIsSet() public {
        AegisModule fresh = new AegisModule(forwarder);
        uint256 id = fresh.requestAudit(token);
        vm.prank(forwarder);
        vm.expectRevert(AegisModule.UntrustedWorkflow.selector);
        fresh.onReport(_metadata(bytes32(0)), abi.encode(id, uint256(0)));
    }

    function test_onReport_cannotBeReplayed() public {
        uint256 id = _request(agent1, token);
        bytes memory report = abi.encode(id, uint256(0));
        vm.prank(forwarder);
        module.onReport(_metadata(WORKFLOW_ID), report);
        _swap(agent1, token, 0.1 ether);

        vm.prank(forwarder);
        vm.expectRevert(AegisModule.NoPendingRequest.selector);
        module.onReport(_metadata(WORKFLOW_ID), report);
    }

    // ─── Ownership ───────────────────────────────────────────────────────────

    function test_ownerOnlyFunctionsRefuseOthers() public {
        uint256 id = _request(agent1, token);
        bytes[] memory calls = new bytes[](8);
        calls[0] = abi.encodeCall(module.subscribeAgent, (stranger, 1 ether));
        calls[1] = abi.encodeCall(module.revokeAgent, (agent1));
        calls[2] = abi.encodeCall(module.setRiskMask, (0));
        calls[3] = abi.encodeCall(module.setFirewallConfig, ("{}"));
        calls[4] = abi.encodeCall(module.setTrustedWorkflow, (bytes32(uint256(1))));
        calls[5] = abi.encodeCall(module.withdrawETH, (1));
        calls[6] = abi.encodeCall(module.withdrawERC20, (token, 1));
        calls[7] = abi.encodeCall(module.onReportDirect, (id, 0));

        for (uint256 i = 0; i < calls.length; i++) {
            vm.prank(stranger);
            (bool ok, bytes memory result) = address(module).call(calls[i]);
            assertFalse(ok);
            assertEq(bytes4(result), AegisModule.NotOwner.selector);
        }
    }

    function test_onInstall_neverChangesTheOwner() public {
        vm.prank(stranger);
        module.onInstall(abi.encode(stranger));
        assertEq(module.owner(), address(this));
    }

    function test_treasury_depositAndWithdraw() public {
        module.depositETH{ value: 1 ether }();
        assertEq(module.getTreasuryBalance(), 11 ether);
        module.withdrawETH(11 ether);
        assertEq(module.getTreasuryBalance(), 0);
    }
}

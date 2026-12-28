// SPDX-License-Identifier: MIT
pragma solidity ^0.8.23;

import { IERC7579Module } from "./interfaces/IERC7579Module.sol";
import { IERC165, IReceiver } from "./interfaces/IReceiver.sol";

interface IERC20 {
    function transfer(address to, uint256 amount) external returns (bool);
}

/**
 * @title AegisModule
 * @notice Gives each trading agent a spending limit and refuses a trade until the token has been
 *         checked for that agent.
 *
 *         1. An agent calls `requestAudit(token)`.
 *         2. The checker reports a 16-bit risk code for that request.
 *         3. If no blocked bit is set, that agent may make one trade in that token.
 *
 * @dev This contract holds the trading funds itself. It never spends from a Safe, and the swap is
 *      simulated: the budget goes down and an event is emitted, but no tokens are bought.
 *      An "agent" is whichever address calls. Several keys acting through one Safe look like one
 *      agent and share one budget.
 */
contract AegisModule is IERC7579Module, IReceiver {
    /// ERC-7579 module type for executors.
    uint256 internal constant TYPE_EXECUTOR = 2;

    /// Set by the checker when it could not finish. Blocks the trade whatever `riskMask` says.
    uint16 public constant RISK_CHECK_INCOMPLETE = 1 << 8;

    struct TradeRequest {
        address agent;
        address token;
    }

    address public owner;

    /// The only address that may deliver Chainlink reports.
    address public immutable keystoneForwarder;

    /// The only workflow whose reports are accepted. Zero means none are: the forwarder is shared,
    /// so checking the caller alone would let anybody's workflow approve a token.
    bytes32 public trustedWorkflowId;

    /// Risk bits that block a trade. Everything is blocked by default, including unused bits.
    uint16 public riskMask = type(uint16).max;

    /// Settings passed to the checker with each request, as JSON.
    string public firewallConfig = '{"maxTax":5}';

    /// Remaining budget in wei. Zero means not subscribed.
    mapping(address agent => uint256) public agentAllowances;

    /// Requests waiting for a report. Trade ids start at 1.
    mapping(uint256 tradeId => TradeRequest) public tradeRequests;
    uint256 public nextTradeId = 1;

    /// Only the newest request for an agent and token can be used to trade.
    mapping(address agent => mapping(address token => uint256 tradeId)) public latestTrade;
    mapping(uint256 tradeId => bool) public isCleared;

    event AuditRequested(
        uint256 indexed tradeId,
        address indexed user,
        address indexed targetToken,
        string firewallConfig
    );
    event ClearanceUpdated(
        uint256 indexed tradeId,
        address indexed agent,
        address indexed token,
        uint256 riskCode,
        bool approved
    );
    event SwapSimulated(
        uint256 indexed tradeId,
        address indexed agent,
        address indexed token,
        uint256 amountIn,
        uint256 simulatedAmountOut
    );
    event AgentSubscribed(address indexed agent, uint256 budget);
    event AgentRevoked(address indexed agent);
    event RiskMaskUpdated(uint16 mask);
    event FirewallConfigUpdated(string config);
    event TrustedWorkflowUpdated(bytes32 workflowId);
    event TreasuryDeposit(address indexed from, uint256 amount);
    event TreasuryWithdrawal(address indexed to, uint256 amount);

    error NotKeystoneForwarder();
    error UntrustedWorkflow();
    error NoPendingRequest();
    error TokenNotCleared();
    error InvalidAddress();
    error NotAuthorized();
    error NotOwner();
    error InsufficientBudget();
    error InsufficientTreasury();
    error ZeroSlippageNotAllowed();
    error NothingDeposited();
    error TransferFailed();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    modifier onlyOwnerOrAgent() {
        if (msg.sender != owner && agentAllowances[msg.sender] == 0) revert NotAuthorized();
        _;
    }

    constructor(address _keystoneForwarder) {
        keystoneForwarder = _keystoneForwarder;
        owner = msg.sender;
    }

    receive() external payable {
        emit TreasuryDeposit(msg.sender, msg.value);
    }

    // ─── ERC-7579 ────────────────────────────────────────────────────────────

    /// @dev Installing changes nothing. In particular it must never change the owner: anyone can
    ///      call this.
    function onInstall(bytes calldata) external { }

    function onUninstall(bytes calldata) external { }

    function isModuleType(uint256 typeId) external pure returns (bool) {
        return typeId == TYPE_EXECUTOR;
    }

    // ─── Owner ───────────────────────────────────────────────────────────────

    function depositETH() external payable {
        if (msg.value == 0) revert NothingDeposited();
        emit TreasuryDeposit(msg.sender, msg.value);
    }

    function subscribeAgent(address agent, uint256 budget) external onlyOwner {
        if (agent == address(0)) revert InvalidAddress();
        agentAllowances[agent] = budget;
        emit AgentSubscribed(agent, budget);
    }

    function revokeAgent(address agent) external onlyOwner {
        agentAllowances[agent] = 0;
        emit AgentRevoked(agent);
    }

    function setRiskMask(uint16 mask) external onlyOwner {
        riskMask = mask;
        emit RiskMaskUpdated(mask);
    }

    function setFirewallConfig(string calldata config) external onlyOwner {
        firewallConfig = config;
        emit FirewallConfigUpdated(config);
    }

    function setTrustedWorkflow(bytes32 workflowId) external onlyOwner {
        trustedWorkflowId = workflowId;
        emit TrustedWorkflowUpdated(workflowId);
    }

    function withdrawETH(uint256 amount) external onlyOwner {
        if (address(this).balance < amount) revert InsufficientTreasury();
        emit TreasuryWithdrawal(owner, amount);
        (bool sent,) = payable(owner).call{ value: amount }("");
        if (!sent) revert TransferFailed();
    }

    function withdrawERC20(address token, uint256 amount) external onlyOwner {
        if (!IERC20(token).transfer(owner, amount)) revert TransferFailed();
    }

    function getTreasuryBalance() external view returns (uint256) {
        return address(this).balance;
    }

    // ─── Step 1: ask ─────────────────────────────────────────────────────────

    /// @notice Ask for a token to be checked. Cancels the caller's earlier approval for it.
    function requestAudit(address token) external onlyOwnerOrAgent returns (uint256 tradeId) {
        if (token == address(0)) revert InvalidAddress();

        tradeId = nextTradeId++;
        tradeRequests[tradeId] = TradeRequest({ agent: msg.sender, token: token });
        latestTrade[msg.sender][token] = tradeId;

        emit AuditRequested(tradeId, msg.sender, token, firewallConfig);
    }

    // ─── Step 2: report ──────────────────────────────────────────────────────

    /// @notice Called by Chainlink's forwarder.
    /// @param metadata Packed workflow id (32 bytes), workflow name (10), workflow owner (20),
    ///        and in production a two-byte report id.
    /// @param report ABI-encoded `(uint256 tradeId, uint256 riskCode)`.
    function onReport(bytes calldata metadata, bytes calldata report) external {
        if (msg.sender != keystoneForwarder) revert NotKeystoneForwarder();
        if (
            trustedWorkflowId == bytes32(0) || metadata.length < 62
                || bytes32(metadata[:32]) != trustedWorkflowId
        ) revert UntrustedWorkflow();

        (uint256 tradeId, uint256 riskCode) = abi.decode(report, (uint256, uint256));
        _processReport(tradeId, riskCode);
    }

    /// @notice The owner delivers the checker's result by hand. The demo uses this path, and it
    ///         means the owner is trusted to pass on the real result.
    function onReportDirect(uint256 tradeId, uint256 riskCode) external onlyOwner {
        _processReport(tradeId, riskCode);
    }

    function supportsInterface(bytes4 interfaceId) external pure returns (bool) {
        return interfaceId == type(IReceiver).interfaceId
            || interfaceId == type(IERC165).interfaceId;
    }

    function _processReport(uint256 tradeId, uint256 riskCode) internal {
        TradeRequest memory request = tradeRequests[tradeId];
        if (request.agent == address(0)) revert NoPendingRequest();

        delete tradeRequests[tradeId]; // a report can be used once

        // The full 256 bits are checked, so a code too big for the mask is refused, not cut down.
        bool approved = riskCode <= type(uint16).max
            && (riskCode & (uint256(riskMask) | RISK_CHECK_INCOMPLETE)) == 0;
        if (approved) isCleared[tradeId] = true;

        emit ClearanceUpdated(tradeId, request.agent, request.token, riskCode, approved);
    }

    // ─── Step 3: trade ───────────────────────────────────────────────────────

    function isApproved(address agent, address token) public view returns (bool) {
        return isCleared[latestTrade[agent][token]];
    }

    /// @notice Make one simulated trade. The owner needs a check too, but has no budget limit.
    function triggerSwap(address token, uint256 amountIn, uint256 amountOutMinimum)
        external
        onlyOwnerOrAgent
    {
        if (!isApproved(msg.sender, token)) revert TokenNotCleared();
        if (address(this).balance < amountIn) revert InsufficientTreasury();
        if (amountOutMinimum == 0) revert ZeroSlippageNotAllowed();

        if (msg.sender != owner) {
            if (agentAllowances[msg.sender] < amountIn) revert InsufficientBudget();
            agentAllowances[msg.sender] -= amountIn;
        }

        uint256 tradeId = latestTrade[msg.sender][token];
        isCleared[tradeId] = false; // one check, one trade

        // No exchange is called. The 1:1000 rate is made up.
        emit SwapSimulated(tradeId, msg.sender, token, amountIn, amountIn * 1000);
    }

    function getTradeRequest(uint256 tradeId) external view returns (address token, bool exists) {
        TradeRequest memory request = tradeRequests[tradeId];
        return (request.token, request.agent != address(0));
    }
}

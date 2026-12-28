// SPDX-License-Identifier: MIT
pragma solidity ^0.8.23;

interface IERC165 {
    function supportsInterface(bytes4 interfaceId) external view returns (bool);
}

/// @dev Chainlink's receiver interface: metadata first, report second. The forwarder checks
///      `supportsInterface` before it delivers a report.
///      https://docs.chain.link/cre/guides/workflow/using-evm-client/onchain-write/building-consumer-contracts
interface IReceiver is IERC165 {
    function onReport(bytes calldata metadata, bytes calldata report) external;
}

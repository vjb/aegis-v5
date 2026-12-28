// SPDX-License-Identifier: MIT
pragma solidity ^0.8.23;

/// @dev The part of ERC-7579 every module must offer. https://eips.ethereum.org/EIPS/eip-7579
interface IERC7579Module {
    function onInstall(bytes calldata data) external;
    function onUninstall(bytes calldata data) external;
    function isModuleType(uint256 moduleTypeId) external view returns (bool);
}

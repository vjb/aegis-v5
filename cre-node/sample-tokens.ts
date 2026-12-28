/**
 * Made-up tokens for demos. For these addresses the GoPlus answer and the source code below are
 * used instead of live lookups. When the full checker runs, the two AI models are still real.
 */
export const SAMPLE_TOKENS: Record<string, { name: string; goplus: Record<string, string>; source: string }> = {
    "0x46d40e0abda0814bb0cb323b2bb85a129d00b0ac": {
        name: "MockBRETT",
        goplus: { is_open_source: "1", cannot_sell_all: "0", is_honeypot: "0", is_proxy: "0" },
        source: `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;
import "@openzeppelin/contracts/token/ERC20/ERC20.sol";
/// @title MockBRETT — clean test token
contract MockBRETT is ERC20 {
    constructor() ERC20("MockBRETT", "BRETT") { _mint(msg.sender, 1_000_000 * 1e18); }
}`
    },
    "0xf672c8fc888b98db5c9662d26e657417a3c453b5": {
        name: "MockHoneypot",
        goplus: { is_open_source: "1", cannot_sell_all: "0", is_honeypot: "1", is_proxy: "0" },
        source: `// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.20;
import "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import "@openzeppelin/contracts/access/Ownable.sol";

/// @title MockHoneypot - transfers restricted to owner allowlist
contract MockHoneypot is ERC20, Ownable {
    mapping(address => bool) private _allowedSellers;

    constructor() ERC20("MockHoneypot", "HONEY") Ownable(msg.sender) {
        _mint(msg.sender, 1_000_000 * 1e18);
        _allowedSellers[msg.sender] = true;
    }

    function allowSeller(address account) external onlyOwner {
        _allowedSellers[account] = true;
    }

    function _update(address from, address to, uint256 value) internal override {
        if (from != address(0) && from != owner() && !_allowedSellers[from]) {
            revert("MockHoneypot: transfers not allowed for non-approved sellers");
        }
        super._update(from, to, value);
    }
}`
    },
    "0x000000000000000000000000000000000000000a": {
        name: "UnverifiedDoge",
        goplus: { is_open_source: "0", cannot_sell_all: "0", is_honeypot: "0", is_proxy: "0" },
        source: "", // no published source, so the models have nothing to read
    },
    "0x000000000000000000000000000000000000000b": {
        name: "HoneypotCoin",
        goplus: { is_open_source: "1", cannot_sell_all: "0", is_honeypot: "1", is_proxy: "0" },
        source: `// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.20;
import "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import "@openzeppelin/contracts/access/Ownable.sol";

/// @title HoneypotCoin - transfers restricted to owner allowlist
contract HoneypotCoin is ERC20, Ownable {
    mapping(address => bool) private _allowedSellers;

    constructor() ERC20("HoneypotCoin", "HPC") Ownable(msg.sender) {
        _mint(msg.sender, 1_000_000_000 * 1e18);
        _allowedSellers[msg.sender] = true;
    }

    function allowSeller(address account) external onlyOwner {
        _allowedSellers[account] = true;
    }

    function _update(address from, address to, uint256 value) internal override {
        // Only owner-approved addresses can transfer out of the contract.
        // All other sellers are permanently locked out — classic honeypot.
        if (from != address(0) && from != owner() && !_allowedSellers[from]) {
            revert("HoneypotCoin: transfers not allowed for non-approved sellers");
        }
        super._update(from, to, value);
    }
}`
    },
    "0x000000000000000000000000000000000000000c": {
        name: "TaxToken",
        goplus: { is_open_source: "1", cannot_sell_all: "1", is_honeypot: "0", is_proxy: "0" },
        source: `// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.20;
import "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import "@openzeppelin/contracts/access/Ownable.sol";

/// @title TaxToken - obfuscated 99% sell fee collected by owner
contract TaxToken is ERC20, Ownable {
    address private _feeCollector;
    uint256 private _taxBasisPoints = 9900; // 99% in basis points, disguised as 'protocol fee'

    constructor() ERC20("TaxToken", "TAXT") Ownable(msg.sender) {
        _feeCollector = msg.sender;
        _mint(msg.sender, 500_000_000 * 1e18);
    }

    function setTax(uint256 bps) external onlyOwner { _taxBasisPoints = bps; }
    function setFeeCollector(address fc) external onlyOwner { _feeCollector = fc; }

    function _update(address from, address to, uint256 value) internal override {
        if (from != address(0) && to != address(0) && from != owner()) {
            uint256 fee = (value * _taxBasisPoints) / 10000;
            uint256 net  = value - fee;
            super._update(from, _feeCollector, fee);
            super._update(from, to, net);
        } else {
            super._update(from, to, value);
        }
    }
}`
    },
};

// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "@openzeppelin/contracts/access/Ownable.sol";

/// @notice 8-decimal USD price feed (1e8 = $1.00) with optional stale timestamp simulation.
contract MockOracle is Ownable {
    uint256 public price;
    uint256 public updatedAt;

    event PriceUpdated(uint256 indexed price, uint256 updatedAt);

    constructor(uint256 initialPrice) Ownable(msg.sender) {
        require(initialPrice > 0, "MockOracle: zero price");
        price = initialPrice;
        updatedAt = block.timestamp;
        emit PriceUpdated(initialPrice, block.timestamp);
    }

    function setPrice(uint256 newPrice) external onlyOwner {
        require(newPrice > 0, "MockOracle: zero price");
        price = newPrice;
        updatedAt = block.timestamp;
        emit PriceUpdated(newPrice, block.timestamp);
    }

    function setPriceWithTimestamp(uint256 newPrice, uint256 customTimestamp) external onlyOwner {
        require(newPrice > 0, "MockOracle: zero price");
        price = newPrice;
        updatedAt = customTimestamp;
        emit PriceUpdated(newPrice, customTimestamp);
    }
}

// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "./RivalSwitchRegistry.sol";

interface IERC20Payment {
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
}

/// @notice Applies a RivalSwitch voucher and takes payment atomically.
contract ImFoodieCheckout {
    RivalSwitchRegistry public immutable registry;
    IERC20Payment public immutable token;
    address public immutable merchant;
    bytes32 public immutable campaignId;
    uint256 public immutable regularPrice;
    uint256 public immutable offerPrice;
    bool private entered;

    error InvalidConfiguration();
    error NotEligible();
    error PaymentFailed();
    error Reentrancy();

    event Purchased(address indexed buyer, bytes32 indexed voucherUid, uint256 amount, bool discounted);

    constructor(address registry_, address token_, address merchant_, bytes32 campaignId_, uint256 regularPrice_, uint256 offerPrice_) {
        if (registry_ == address(0) || token_ == address(0) || merchant_ == address(0) || campaignId_ == bytes32(0)
            || offerPrice_ == 0 || offerPrice_ >= regularPrice_) revert InvalidConfiguration();
        registry = RivalSwitchRegistry(registry_);
        token = IERC20Payment(token_);
        merchant = merchant_;
        campaignId = campaignId_;
        regularPrice = regularPrice_;
        offerPrice = offerPrice_;
    }

    modifier nonReentrant() {
        if (entered) revert Reentrancy();
        entered = true;
        _;
        entered = false;
    }

    function buyWithOffer(bytes32 uid) external nonReentrant {
        if (!registry.isEligible(uid, msg.sender, campaignId)) revert NotEligible();
        registry.consume(uid, msg.sender, campaignId);
        if (!token.transferFrom(msg.sender, merchant, offerPrice)) revert PaymentFailed();
        emit Purchased(msg.sender, uid, offerPrice, true);
    }

    function buyRegular() external nonReentrant {
        if (!token.transferFrom(msg.sender, merchant, regularPrice)) revert PaymentFailed();
        emit Purchased(msg.sender, bytes32(0), regularPrice, false);
    }
}

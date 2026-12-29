// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {RivalSwitchRegistry} from "./RivalSwitchRegistry.sol";

interface IERC20Payment {
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
    function permit(address owner, address spender, uint256 value, uint256 deadline, uint8 v, bytes32 r, bytes32 s)
        external;
}

/// @notice Redeems a RivalSwitch voucher and takes payment atomically.
/// One checkout serves every campaign; the merchant sets a price for each.
contract ImFoodieCheckout {
    struct Permit {
        uint256 deadline;
        uint8 v;
        bytes32 r;
        bytes32 s;
    }

    RivalSwitchRegistry public immutable registry;
    IERC20Payment public immutable token;
    address public immutable merchant;
    uint256 public immutable regularPrice;
    /// @notice Discounted price per campaign. Zero means the campaign is closed.
    mapping(bytes32 campaignId => uint256) public offerPrice;
    bool private entered;

    error InvalidConfiguration();
    error Unauthorized();
    error CampaignClosed();
    error NotRecipient();
    error PriceChanged();
    error PaymentFailed();
    error Reentrancy();

    event OfferChanged(bytes32 indexed campaignId, uint256 price);
    event Purchased(address indexed buyer, bytes32 indexed voucherUid, uint256 amount, bool discounted);

    constructor(address registry_, address token_, address merchant_, uint256 regularPrice_) {
        if (registry_ == address(0) || token_ == address(0) || merchant_ == address(0) || regularPrice_ == 0) {
            revert InvalidConfiguration();
        }
        registry = RivalSwitchRegistry(registry_);
        token = IERC20Payment(token_);
        merchant = merchant_;
        regularPrice = regularPrice_;
    }

    modifier nonReentrant() {
        if (entered) revert Reentrancy();
        entered = true;
        _;
        entered = false;
    }

    function setOffer(bytes32 campaignId, uint256 price) external {
        if (msg.sender != merchant) revert Unauthorized();
        if (campaignId == bytes32(0) || price >= regularPrice) revert InvalidConfiguration();
        offerPrice[campaignId] = price;
        emit OfferChanged(campaignId, price);
    }

    /// @param maxPrice Highest amount the buyer agreed to, in case the merchant changes the offer.
    function buyWithOffer(RivalSwitchRegistry.Voucher calldata voucher, bytes calldata signature, uint256 maxPrice)
        external
        nonReentrant
    {
        _buyWithOffer(voucher, signature, maxPrice);
    }

    /// @notice Approves and pays in one transaction with an EIP-2612 signature for `maxPrice`.
    function buyWithOfferAndPermit(
        RivalSwitchRegistry.Voucher calldata voucher,
        bytes calldata signature,
        uint256 maxPrice,
        Permit calldata permit
    ) external nonReentrant {
        // Anyone can submit a permit seen in the mempool first. That uses up its
        // nonce but still sets the allowance, so continue and let transferFrom decide.
        try token.permit(msg.sender, address(this), maxPrice, permit.deadline, permit.v, permit.r, permit.s) {} catch {}
        _buyWithOffer(voucher, signature, maxPrice);
    }

    function buyRegular() external nonReentrant {
        _pay(regularPrice);
        emit Purchased(msg.sender, bytes32(0), regularPrice, false);
    }

    function _buyWithOffer(RivalSwitchRegistry.Voucher calldata voucher, bytes calldata signature, uint256 maxPrice)
        private
    {
        if (voucher.recipient != msg.sender) revert NotRecipient();
        uint256 price = offerPrice[voucher.campaignId];
        if (price == 0) revert CampaignClosed();
        if (price > maxPrice) revert PriceChanged();
        bytes32 uid = registry.redeem(voucher, signature);
        _pay(price);
        emit Purchased(msg.sender, uid, price, true);
    }

    function _pay(uint256 amount) private {
        if (!token.transferFrom(msg.sender, merchant, amount)) revert PaymentFailed();
    }
}

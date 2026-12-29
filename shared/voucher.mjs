import { TypedDataEncoder, id } from 'ethers';

const VOUCHER_TYPES = {
  Voucher: [
    { name: 'campaignId', type: 'bytes32' },
    { name: 'recipient', type: 'address' },
    { name: 'nullifier', type: 'bytes32' },
    { name: 'generation', type: 'uint256' },
    { name: 'expiresAt', type: 'uint64' },
  ],
};
const VOUCHER_TUPLE = '(bytes32 campaignId,address recipient,bytes32 nullifier,uint256 generation,uint64 expiresAt)';

export const registryAbi = [
  'function issuer() view returns (address)',
  'function authorizedCheckout(address) view returns (bool)',
  'function setAuthorizedCheckout(address checkout,bool authorized)',
  'function usedNullifiers(bytes32,bytes32) view returns (bool)',
  'function nullifierGeneration(bytes32,bytes32) view returns (uint256)',
  'function resetForDemo(bytes32 campaignId,bytes32 nullifier)',
  `function hashVoucher(${VOUCHER_TUPLE} voucher) view returns (bytes32)`,
  `function voucherStatus(${VOUCHER_TUPLE} voucher,bytes signature) view returns (uint8)`,
  'error Unauthorized()',
  'error InvalidVoucher(uint8 status)',
];

export const checkoutAbi = [
  'function registry() view returns (address)',
  'function token() view returns (address)',
  'function merchant() view returns (address)',
  'function regularPrice() view returns (uint256)',
  'function offerPrice(bytes32) view returns (uint256)',
  'function setOffer(bytes32 campaignId,uint256 price)',
  `function buyWithOffer(${VOUCHER_TUPLE} voucher,bytes signature,uint256 maxPrice)`,
  `function buyWithOfferAndPermit(${VOUCHER_TUPLE} voucher,bytes signature,uint256 maxPrice,(uint256 deadline,uint8 v,bytes32 r,bytes32 s) permit)`,
  'error InvalidVoucher(uint8 status)',
  'error CampaignClosed()',
  'error NotRecipient()',
  'error PriceChanged()',
  'error PaymentFailed()',
];

/** Index matches RivalSwitchRegistry.Status. */
export const VOUCHER_STATUS = ['available', 'invalid', 'expired', 'used', 'reset'];

export const campaignIdOf = (campaign) => id(campaign.slug);

function voucherDomain({ chainId, registry }) {
  return { name: 'RivalSwitch', version: '1', chainId, verifyingContract: registry };
}

export async function signVoucher(signer, deployment, voucher) {
  const domain = voucherDomain(deployment);
  return {
    voucher,
    signature: await signer.signTypedData(domain, VOUCHER_TYPES, voucher),
    uid: TypedDataEncoder.hash(domain, VOUCHER_TYPES, voucher),
  };
}

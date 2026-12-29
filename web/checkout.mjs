import { Signature, TypedDataEncoder } from 'ethers';
import { campaignIdOf } from '../shared/voucher.mjs';

export const tokenAbi = [
  'function balanceOf(address) view returns (uint256)',
  'function allowance(address,address) view returns (uint256)',
  'function approve(address,uint256) returns (bool)',
  'function name() view returns (string)',
  'function version() view returns (string)',
  'function nonces(address) view returns (uint256)',
  'function DOMAIN_SEPARATOR() view returns (bytes32)',
];

const PERMIT_TYPES = {
  Permit: [
    { name: 'owner', type: 'address' },
    { name: 'spender', type: 'address' },
    { name: 'value', type: 'uint256' },
    { name: 'nonce', type: 'uint256' },
    { name: 'deadline', type: 'uint256' },
  ],
};
const PERMIT_LIFETIME = 20 * 60;

const rejectedByUser = (error) => error?.code === 'ACTION_REJECTED';

/** Signs an EIP-2612 permit, or returns null when the token or wallet cannot. */
async function signPermit({ signer, token, spender, value, chainId }) {
  try {
    const owner = await signer.getAddress();
    const [name, version, nonce, separator, verifyingContract] = await Promise.all([
      token.name(), token.version(), token.nonces(owner), token.DOMAIN_SEPARATOR(), token.getAddress(),
    ]);
    const domain = { name, version, chainId, verifyingContract };
    if (TypedDataEncoder.hashDomain(domain) !== separator) return null;
    const deadline = Math.floor(Date.now() / 1000) + PERMIT_LIFETIME;
    const { v, r, s } = Signature.from(await signer.signTypedData(domain, PERMIT_TYPES, { owner, spender, value, nonce, deadline }));
    return { deadline, v, r, s };
  } catch (error) {
    if (rejectedByUser(error)) throw error;
    return null;
  }
}

/** Pays the campaign's price in one transaction, or approve + pay as a fallback. */
export async function buyWithVoucher({ signer, token, checkout, claim, campaign, chainId, notify = () => {} }) {
  const owner = await signer.getAddress();
  const spender = await checkout.getAddress();
  const [price, balance, allowance] = await Promise.all([
    checkout.offerPrice(campaignIdOf(campaign)), token.balanceOf(owner), token.allowance(owner, spender),
  ]);
  if (price === 0n) throw new Error('這個優惠活動已結束。');
  if (balance < price) throw new Error('付款代幣餘額不足，請先到水龍頭領取。');
  if (allowance < price) {
    notify('請在錢包簽署付款授權，這一步不需要 gas。');
    const permit = await signPermit({ signer, token, spender, value: price, chainId });
    if (permit) {
      notify('請在錢包確認結帳交易。');
      return checkout.buyWithOfferAndPermit(claim.voucher, claim.signature, price, permit);
    }
    notify('錢包不支援簽名授權，請先核准這筆付款。');
    await (await token.approve(spender, price)).wait();
  }
  notify('請在錢包確認結帳交易。');
  return checkout.buyWithOffer(claim.voucher, claim.signature, price);
}

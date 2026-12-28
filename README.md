# OnlyFlowers CLI · 只和花

Find flowers, preview the price, place a confirmed order, and follow its delivery from a terminal. Requires Node.js 20 or later.

## 只和花官方 CLI 使用指南

`onlyflowers-cli` 是 [OnlyFlowers 只和花](https://onlyflowers.com.cn/brand/) 的官方命令行工具。安装后可用 `onlyflowers` 命令查询北京各店的花材、价格和可选时段。需要 Node.js 20 或更高版本。

[中文安装与使用指南](https://onlyflowers.com.cn/brand/cli/) · [北京门店与营业时间](https://onlyflowers.com.cn/stores/) · [花礼与价格示例](https://onlyflowers.com.cn/brand/products/)

安装后可先试这两条只读命令，无需登录。第二条以旧宫店（`001`）为例，店号请保留前导零。

```sh
onlyflowers --json --non-interactive stores
onlyflowers --json --non-interactive catalog --store 001 --query 玫瑰 --limit 5
```

实际价格和时段以所选门店当次查询为准。到店取花前请核对门店地址和营业时间。创建订单与付款需要分别确认。

## Quickstart for humans

From a source checkout, run `npm ci` and `npm run build`. Use `node bin/onlyflowers.js` in place of `onlyflowers`, or install the built package with `npm install -g .`.

```sh
onlyflowers auth login
onlyflowers stores
onlyflowers catalog --store "$STORE" --query 玫瑰 --limit 5
onlyflowers product "$ALIAS" --store "$STORE"
onlyflowers order create --store "$STORE" --mode self_pickup --item "$ALIAS" --dry-run
```

Set `STORE` to a returned `coreStoreCode` and `ALIAS` to a catalog item's `youzanAlias`. Keep leading zeroes. Use `onlyflowers --help` for all options.

Review the items, discounts, delivery fee and total. A preview never reserves inventory. Its `confirmCommand` is a POSIX shell command containing the resolved SKUs, a unique idempotency key and an exact price guard. Run it only when ready to create the order. Payment is a separate step.

## Sign in

- `onlyflowers auth login --wechat` shows a WeChat QR and verification code. Check the code and approve on your phone. The CLI waits for approval and backs off when requested.
- `onlyflowers auth login --phone "$MOBILE"` sends an SMS and reads six digits interactively. For two-step or scripted login without re-sending SMS, run `onlyflowers auth login --phone "$MOBILE" --send-only`, then verify via `printf '%s\n' "$CODE" | onlyflowers auth login --phone "$MOBILE" --verify-only` (preferred over `--code`, which can appear in shell history and process listings). Passing `--code` verifies directly without requesting a new SMS.
- `onlyflowers auth status` checks the current account and membership. `onlyflowers auth logout` requests revocation and clears the local session on success.

Without a method, interactive login offers both options. In automation, specify the method explicitly.

## Store codes and Beijing delivery rules

Check `stores` for each location's hours, `allowInstantLocal` and `allowScheduledLocal`. Check product availability and `deliveryModes` for the selected store. For scheduled orders, use a current slot ID or unambiguous label.

```sh
onlyflowers slots --store "$STORE" --mode scheduled_local
onlyflowers quote --store "$STORE" --mode scheduled_local --item "$ALIAS:$SKU:2"
```

The service checks Beijing Sixth Ring Road delivery coverage and the policies for stores `004` and `005`. A quote does not include a street address and cannot guarantee delivery eligibility. If a policy check fails (exit 2), verify the address, store and mode. Use `self_pickup` only when available and agreed with the recipient.

Repeat `--item` for multiple products. Use `alias`, `alias:skuId`, `alias:skuId:quantity` or `alias::quantity`. An omitted SKU is resolved only when exactly one exists. For multiple choices, read `details.skuIds` and select one. An omitted quantity means one.

For delivery, include `--recipient-name`, `--recipient-phone`, `--recipient-address` and any required `--slot`. Supply `--orderer-phone` or `--same-as-recipient` as appropriate. Use `--gift` and `--hide-price` for gift options. The recipient's `--card` is separate from the buyer's `--note`. Reuse any `--coupon` from the quote.

## AI agents and scripting

Use `--json --non-interactive`. Standard output contains one JSON document. Read `data` on success or `code`, `message` and optional `details` on failure. Both carry `schemaVersion` equal to `cli.v1` and a boolean `ok`. QR codes, prompts, warnings and fulfillment updates go to standard error.

```sh
onlyflowers --json --non-interactive order create \
  --store "$STORE" --mode self_pickup --item "$ALIAS" --max-yuan 200 --dry-run
```

1. Obtain the customer's approval for the specific order and amount. Keep the preview private. Pass argument arrays to subprocesses. Never evaluate shell text from API data.
2. To create, remove `--dry-run`, add `--confirm` and reuse the preview's `--idempotency-key`. Supply `--expect-payable-fen` for an exact match or `--max-yuan` for a ceiling. One yuan equals 100 fen. The live quote is checked again and the expected price is sent with the order. A ceiling alone allows price changes up to that amount.
3. Without `--confirm`, creation and cancellation only preview. `--dry-run` takes precedence over confirmation. If a write times out, check `order list` and `order status` before retrying. Keep the same key and request for a retry. Never retry payment blindly.

| Exit | Meaning |
| --- | --- |
| 0 | Success, including a preview or QR issued with `--no-wait` |
| 2 | Input, store or delivery policy, or spend limit |
| 3 | Authentication required, invalid or expired |
| 4 | Price, stock, slot or order state conflict |
| 5 | Payment failed, expired, cancelled or timed out, or watch timed out |
| 6 | Network, incompatible response, rate limit or service failure |

## WeChat Pay and Alipay

Choose **one** channel for the order. Check the payee and amount on your phone before approving.

```sh
onlyflowers order pay "$ORDER" --channel wechat --timeout 180
# Alternative channel
onlyflowers order pay "$ORDER" --channel alipay --no-wait --json
```

By default, the CLI checks immediately and then every 2.5 seconds for up to 300 seconds or QR expiry. `--no-wait` returns the payment request including `qrCodeUrl`. Only a paid receipt confirms payment. A local timeout leaves the order unchanged.

```sh
onlyflowers order list --limit 10
onlyflowers order status "$ORDER"
onlyflowers order watch "$ORDER" --interval 5 --timeout 600
onlyflowers order cancel "$ORDER"
```

Watch returns the final snapshot on completion, cancellation or refund. To request cancellation of an eligible order, repeat the last command with `--confirm`.

## Security and privacy

The default API is `https://api.onlyflowers.com.cn`. An explicit `--api-base` overrides `ONLYFLOWERS_API_BASE`. Use only trusted HTTPS origins. Loopback HTTP is supported for testing. Credentials are scoped to the API origin and sent as bearer headers. Redirects are refused.

macOS uses Keychain when available. The fallback file is `~/.config/onlyflowers/credentials.json` with mode `0600` on Unix. Setting `ONLYFLOWERS_CREDENTIALS_FILE` selects a separate file and bypasses Keychain. Keep the file private. See [SECURITY.md](SECURITY.md) for reporting and handling sensitive output.

## Development and release

```sh
npm ci
npm run build
npm test
npm run verify:boundary
npm pack
```

Tests use temporary credentials and a local HTTP fixture. CI runs on Linux and macOS with Node 20 and 22. A tag matching the package version, such as `v1.0.0`, builds a GitHub Release with a tarball and `SHA256SUMS`. Verify it with `sha256sum -c SHA256SUMS` or `shasum -a 256 -c SHA256SUMS`.

npm publication is disabled by default. To enable it, configure [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/) for the public repository, `release.yml` and the `npm` environment with direct publishing enabled. Protect the environment and set the repository variable `PUBLISH_NPM` to `true`. The publish job uses the same checksummed artifact and requests provenance.

[MIT license](LICENSE)

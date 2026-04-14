export type Locale = "en" | "zh-CN";

export const LOCALE_STORAGE_KEY = "liyield-locale";

export const LOCALE_LABELS: Record<Locale, string> = {
  en: "English",
  "zh-CN": "简体中文",
};

/** Flag emoji for compact language control (US / CN). */
export const LOCALE_FLAGS: Record<Locale, string> = {
  en: "\u{1F1FA}\u{1F1F8}", // 🇺🇸
  "zh-CN": "\u{1F1E8}\u{1F1F3}", // 🇨🇳
};

/** Flat message keys → string (supports `{name}` interpolation). */
export type MessageDict = Record<string, string>;

export const messages: Record<Locale, MessageDict> = {
  en: {
    nav_dashboard: "Dashboard",
    nav_yieldSwap: "Yield Swap",
    nav_lpPool: "LP Pool",
    nav_api: "API:",
    lang_menu: "Language",

    mode_strategy: "Strategy weighted",
    mode_equal: "Equal weight",

    home_badge: "Powered by LI.FI Composer + Earn-target strategy",
    home_fallbackTitle: "LiYield Index Dashboard",
    home_hero:
      "Users subscribe by depositing into the LiYield vault, then a backend keeper routes treasury capital into supported Earn targets via LI.FI Composer.",
    home_strategyLine:
      "Strategy: {name}. Rebalances {cadence} using the top {topN} pools by trailing {lookback}-day yield.",
    home_apiErrorTitle: "API unreachable",
    home_apiErrorBody:
      "Ensure /api is reverse-proxied to the server, or set LIYIELD_API_PROXY_TARGET for the Next.js server.",
    home_navTitle_onchain: "Total Index NAV (on-chain vault)",
    home_navTitle_fallback: "Total Index NAV (configured model)",
    home_updated: "Updated:",
    home_priceTitle: "ETF Price",
    home_shares: "Shares:",
    home_apyTitle: "Strategy APY (by weights)",
    home_weights: "Weights:",
    home_weights_strategy: "Strategy",
    home_weights_equal: "Equal",
    home_chainsTitle: "Chains covered",
    home_chainsHint: "Targets come from the Earn strategy catalog",
    home_constituents: "Constituents",
    home_constituentsSub: "This is the current basket returned by your chain-off server.",
    home_viewJson: "View API JSON",
    home_col_target: "Target",
    home_col_chain: "Chain",
    home_col_allocation: "Allocation",
    home_col_apy: "APY",
    home_col_weight: "Weight",
    home_rank7d: "7d rank #{rank}",
    home_noTargets:
      "No Earn targets are configured. Tune packages/server/src/config.ts.",
    home_tradeTitle: "Trade Yield With liYIELD",
    home_tradeBody:
      "Post your ETF shares as collateral and take a long or short view on future realized strategy yield.",
    home_openSwap: "Open Yield Swap",
    home_footer:
      "Prototype UI — local demo flow now supports vault deposit/redeem on Anvil, while keeper allocation and market execution remain staged for the next integration step.",

    vault_title: "Deposit Into LiYield",
    vault_subtitle:
      "Deposit USDC from any supported chain into the vault on Base to mint liYIELD shares.",
    vault_usdcBal: "USDC balance ({name})",
    vault_shareBal: "liYIELD balance",
    vault_assets: "Vault assets (USDC)",
    vault_notDeployed:
      "Base vault not deployed yet. Update contracts.base.json with the deployed addresses.",
    vault_demoBanner:
      "Running in local demo mode (dUSDC on Anvil). Deploy to Base to enable LiFi cross-chain deposits.",
    vault_depositCard: "Deposit USDC",
    vault_source: "Source",
    vault_hint_connectEvm:
      "Connect an EVM wallet, then use the network control in the top bar to choose Ethereum, Arbitrum, Base, etc. Your USDC is spent from that network.",
    vault_hint_unsupported:
      "Current network isn’t a supported USDC source. Switch chains with the control in the top bar.",
    vault_hint_evmOkPrefix: "Spending USDC on ",
    vault_hint_evmOkSuffix:
      ". To change, switch networks in the top bar — no second chain menu here.",
    vault_max: "Max",
    vault_size: "Size",
    vault_depositSizeAria: "Deposit size",
    vault_fetchingQuote: "Fetching quote…",
    vault_quoteRetry: "Try again",
    vault_modalCloseBackdrop: "Close dialog",
    vault_youReceive: "You receive (USDC on Base)",
    vault_bridgeFee: "Bridge fee",
    vault_estTime: "Est. time",
    vault_estMin: "~{n} min",
    vault_btn_approving: "Approving…",
    vault_btn_depositing: "Depositing…",
    vault_btn_bridging: "Bridging…",
    vault_btn_demo: "Deposit (demo)",
    vault_btn_deposit: "Deposit",
    vault_btn_bridgeDeposit: "Bridge & Deposit",
    vault_bridgeConfirmTitle: "Confirm cross-chain deposit",
    vault_bridgeConfirmBody:
      "You will sign a transaction that bridges USDC to Base and deposits into the LiYield vault. Estimated USDC on Base: {amount}. Settlement can take several minutes; fees apply.",
    vault_bridgeConfirmCancel: "Cancel",
    vault_bridgeConfirmOk: "Confirm & continue",
    vault_redeemCard: "Redeem liYIELD",
    vault_redeemSub: "Redeems shares for USDC on Base",
    vault_redeemSizeAria: "Redeem size",
    vault_redeemBtn: "Redeem now",
    vault_redeemBtn_queue: "Queue redeem",
    vault_redeemHint_max: "Max redeemable now:",
    status_connect: "Connect a wallet to deposit USDC into the LiYield vault on Base.",
    status_pending: "Transaction pending…",
    status_confirmed: "Confirmed: {hash}",
    status_wallet: "Wallet: {address}",
    source_evm: "EVM",
    source_chain: "Chain {id}",
  },
  "zh-CN": {
    nav_dashboard: "仪表盘",
    nav_yieldSwap: "收益互换",
    nav_lpPool: "LP 池",
    nav_api: "接口：",
    lang_menu: "语言",

    mode_strategy: "策略加权",
    mode_equal: "等额分配",

    home_badge: "由 LI.FI Composer + 收益策略驱动",
    home_fallbackTitle: "LiYield 指数仪表盘",
    home_hero:
      "用户向 LiYield 金库存入资金后，由后端 keeper 通过 LI.FI Composer 将资金路由至目录中的收益目标。",
    home_strategyLine:
      "策略：{name}。按 {cadence} 再平衡，选取过去 {lookback} 日收益排名前 {topN} 的资金池。",
    home_apiErrorTitle: "无法连接 API",
    home_apiErrorBody:
      "请确认 /api 已反代到后端服务，或为 Next.js 服务设置 LIYIELD_API_PROXY_TARGET。",
    home_navTitle_onchain: "指数总净值（链上金库）",
    home_navTitle_fallback: "指数总净值（配置估值）",
    home_updated: "更新：",
    home_priceTitle: "ETF 价格",
    home_shares: "份额：",
    home_apyTitle: "策略 APY（按权重）",
    home_weights: "权重：",
    home_weights_strategy: "策略",
    home_weights_equal: "等额",
    home_chainsTitle: "覆盖链数",
    home_chainsHint: "标的来自收益策略目录",
    home_constituents: "成分",
    home_constituentsSub: "以下为链下服务返回的当前篮子。",
    home_viewJson: "查看 API JSON",
    home_col_target: "标的",
    home_col_chain: "链",
    home_col_allocation: "配置",
    home_col_apy: "APY",
    home_col_weight: "权重",
    home_rank7d: "7 日排名 #{rank}",
    home_noTargets: "未配置收益标的，请调整 packages/server/src/config.ts。",
    home_tradeTitle: "用 liYIELD 交易收益",
    home_tradeBody: "将 ETF 份额作为抵押，对未来策略实现收益做多或做空。",
    home_openSwap: "打开收益互换",
    home_footer:
      "原型界面 — 本地演示支持在 Anvil 上存取金库；keeper 分配与市场上线仍在后续集成阶段。",

    vault_title: "存入 LiYield",
    vault_subtitle: "从任意支持链存入 USDC 至 Base 上的金库，铸造 liYIELD 份额。",
    vault_usdcBal: "USDC 余额（{name}）",
    vault_shareBal: "liYIELD 余额",
    vault_assets: "金库资产（USDC）",
    vault_notDeployed: "Base 金库尚未部署。请在 contracts.base.json 中填入已部署地址。",
    vault_demoBanner: "当前为本地演示（Anvil 上 dUSDC）。部署至 Base 后可启用 LiFi 跨链存款。",
    vault_depositCard: "存入 USDC",
    vault_source: "来源",
    vault_hint_connectEvm:
      "请先连接 EVM 钱包，再在顶栏用网络切换选择 Ethereum、Arbitrum、Base 等；USDC 从该网络支出。",
    vault_hint_unsupported: "当前网络不支持作为 USDC 来源。请在顶栏切换网络。",
    vault_hint_evmOkPrefix: "正在使用 ",
    vault_hint_evmOkSuffix: " 上的 USDC。若要更换网络，请在顶栏切换，此处不再单独选链。",
    vault_max: "最大",
    vault_size: "比例",
    vault_depositSizeAria: "存入比例",
    vault_fetchingQuote: "获取报价中…",
    vault_quoteRetry: "重试",
    vault_modalCloseBackdrop: "关闭对话框",
    vault_youReceive: "到账（Base USDC）",
    vault_bridgeFee: "跨链费用",
    vault_estTime: "预计时间",
    vault_estMin: "约 {n} 分钟",
    vault_btn_approving: "授权中…",
    vault_btn_depositing: "存入中…",
    vault_btn_bridging: "跨链中…",
    vault_btn_demo: "存入（演示）",
    vault_btn_deposit: "存入",
    vault_btn_bridgeDeposit: "跨链并存入",
    vault_bridgeConfirmTitle: "确认跨链存入",
    vault_bridgeConfirmBody:
      "将签名一笔交易：把 USDC 跨链到 Base 并存入 LiYield 金库。预计 Base 上 USDC：{amount}。到账可能需要数分钟，并会产生费用。",
    vault_bridgeConfirmCancel: "取消",
    vault_bridgeConfirmOk: "确认并继续",
    vault_redeemCard: "赎回 liYIELD",
    vault_redeemSub: "在 Base 将份额赎回为 USDC",
    vault_redeemSizeAria: "赎回比例",
    vault_redeemBtn: "立即赎回",
    vault_redeemBtn_queue: "排队赎回",
    vault_redeemHint_max: "当前可立即赎回上限：",
    status_connect: "请连接钱包，向 Base 上的 LiYield 金库存入 USDC。",
    status_pending: "交易确认中…",
    status_confirmed: "已确认：{hash}",
    status_wallet: "钱包：{address}",
    source_evm: "EVM",
    source_chain: "链 {id}",
  },
};

export function interpolate(template: string, vars: Record<string, string | number>): string {
  let s = template;
  for (const [k, v] of Object.entries(vars)) {
    s = s.split(`{${k}}`).join(String(v));
  }
  return s;
}

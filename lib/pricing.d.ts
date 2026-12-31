/**
 * Local language-aware heuristic cost accounting for one compression call.
 *
 * The estimate is model-visible in the tool result so the model can see the
 * "kept tail is the cost" rule the design records. It is also written into the
 * `compaction/summary` ledger as an audit fact.
 *
 * Payback is cost-weighted: cache-miss input tokens and the summary output
 * tokens are priced relative to one cache-hit input token.
 *
 * 中文：一次压缩调用的本地区分语言启发式成本核算。
 * 估算结果在 tool result 里对模型可见，让模型看到设计记录的“保留的 tail 就是成本”
 * 规则；它也会写进 `compaction/summary` ledger 作为审计事实。
 *
 * 回本按成本加权：缓存未命中输入和精炼记忆输出都以一个缓存命中输入 token 的单价为基准。
 */
import type { DecayState } from './state.js';
import type { ResolvedSpan } from './blocks.js';
/**
 * Price multipliers relative to one cache-hit input token.
 * 中文：相对一个缓存命中输入 token 的价格倍率。
 */
export interface PriceRatios {
    readonly cacheMiss: number;
    readonly output: number;
}
/**
 * Estimated one-time cache miss and payback of one compression call.
 * 中文：一次压缩调用估算的一次性 cache miss 和回本请求数。
 */
export interface MissEstimate {
    readonly summaryTokens: number;
    readonly keptTailMessages: number;
    readonly keptTailTokens: number;
    readonly anchorTokens: number;
    readonly oneTimeMissTokens: number;
    /**
     * One-time cost in cache-hit input-token units: the next request's extra
     * cache misses plus the output price of writing the summary.
     * 中文：一次性成本，以缓存命中输入 token 的单价为 1：下一次请求的额外 cache miss
     * 加上写出精炼记忆的输出价格。
     */
    readonly oneTimeCost: number;
    readonly shadowedTokens: number;
    readonly paybackRequests: number | null;
}
/**
 * Estimate the first-request miss and price-weighted payback of folding `spans`
 * into `summaries`.
 * 中文：估算把 `spans` 折叠成 `summaries` 后的首次请求 miss 和按价格加权的回本请求数。
 */
export declare function estimateMiss(state: DecayState, spans: readonly ResolvedSpan[], summaries: readonly string[], ratios: PriceRatios): MissEstimate;

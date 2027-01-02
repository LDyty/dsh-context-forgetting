/**
 * Surface-range resolution and guards for the compression tool.
 *
 * Anchors are handles, not surface indices: a compressed region's interior
 * handles are recycled, so a later message may carry a handle that appeared
 * earlier. A compression range is resolved in surface order:
 *  - `from` must be the left handle of a visible node;
 *  - the default end is the last compressible node before the protected current
 *    turn; a mid-turn forced reminder may instead end at its pre-reminder boundary.
 * The guards enforce the invariants the provider and the design require:
 *  - an unforced fold keeps the current turn; a forced fold ends before its reminder;
 *  - a `from` edge that would split an assistant tool call from its results is
 *    rejected (all results of one assistant tool-call message stay together).
 *
 * 中文：压缩工具的 surface 范围解析与保护。
 * 锚点是句柄，不是 surface 下标：被压缩区间内部的句柄会回收，所以较新的消息可能携带
 * 以前出现过的句柄。压缩范围按 surface 顺序解析：
 *  - `from` 必须是某个可见节点的左句柄；
 *  - 普通终点固定为受保护当前回合之前的最后一个可压缩节点；中途强制提醒可以把终点
 *    改到提醒之前的边界消息。
 * 这里的保护执行 provider 和设计要求的不变量：
 *  - 未受强制提醒影响的折叠保留当前回合；强制折叠在提醒之前结束；
 *  - 会把 assistant tool call 和它的结果切开的 `from` 会被拒绝（同一条 assistant
 *    tool-call 消息的所有结果必须留在同一段）。
 */

import {
  isSelectableNode,
  turnFirstAnchorSeqs,
  turnLastAnchorSeqs,
  visibleAnchorKindOf,
} from './state.js'
import type { DecayState, NodeRecord } from './state.js'
import { formatAnchor } from './anchor.js'
import type { AnchorKind } from './anchor.js'

/**
 * A resolved span ready to be applied.
 * 中文：一条已解析、可直接应用的 span。
 */
export interface ResolvedSpan {
  /**
   * Inclusive surface indices of the compressed slice.
   * 中文：被压缩切片在 surface 上的闭区间下标。
   */
  readonly startIndex: number
  readonly endIndex: number
  /**
   * Pair: left handle of the first compressed message, right boundary or null.
   * 中文：配对：第一条被压缩消息的左句柄，以及右边界或 null。
   */
  readonly from: string
  readonly to: string | null
  readonly shadowed: readonly NodeRecord[]
  readonly shadowedTokens: number
}

/**
 * Actionable error surfaced to the model through the tool result.
 * 中文：通过 tool result 返回给模型的可操作错误。
 */
export class DecayError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'DecayError'
  }
}

/**
 * Fraction of the effective window at which the live distilled-memory stack
 * triggers a forced consolidation from the oldest S# anchor.
 * 中文：存活精炼记忆栈占有效窗口达到该比例后，强制从最早的 S# 锚点合并。
 */
export const MEMORY_STACK_MERGE_RATIO = 0.15

/**
 * Characters allowed per pre-existing memory block in a forced consolidation.
 * 中文：强制合并时，压缩前每个已有精炼记忆块对应的字符预算。
 */
export const MERGED_MEMORY_CHARS_PER_BLOCK = 3_000

/**
 * Index of the first surface node appended during the current (protected) turn.
 * 中文：当前（受保护）回合里第一个新追加 surface 节点的下标。
 */
export function carrierStartIndex(state: DecayState): number {
  if (state.openTurn === null) return state.nodes.length
  for (let index = 0; index < state.nodes.length; index += 1) {
    const node = state.nodes[index]!
    // Replacement nodes (summary blocks) keep older anchors and are foldable;
    // only nodes appended in this turn are the live carrier.
    // 中文：replacement 节点（摘要块）保留较旧的锚点，可以继续被折叠；只有本回合新
    // 追加的节点才是 live carrier。
    if (node.appended && node.createdAtTurn === state.openTurn) return index
  }
  return state.nodes.length
}

/**
 * Last visible anchor at the end of the history that the next forget call may
 * fold, or null when that surface node cannot carry a visible anchor.
 *
 * The endpoint is inclusive: it is either the previous turn's final message
 * (`F#`) or the last surviving distilled-memory block (`S#`) immediately before
 * the protected current turn. Unlike the old exclusive current-turn boundary,
 * naming this anchor must not exclude it from the forgotten range. When the
 * node carries no model-visible anchor, the reminder falls back to the open-ended
 * "forget history starting at from" sentence instead of pointing at an earlier
 * position.
 * 中文：本次 forget 可折叠历史末尾最后一个可见锚点；末尾节点无法携带可见锚点时返回 null。
 * 终点是包含的：它是受保护当前回合之前的上一回合末条消息（F#）或最后一个存活精炼记忆块
 * （S#）。与旧的排他当前回合边界不同，点名这个锚点不能把它排除在遗忘范围之外。末尾节点
 * 没有模型可见锚点时，提醒回退为「遗忘从from锚点（from…）开始的历史。」（没有可用起点时
 * 省略括号），而不是指向更早的位置。
 */
export interface HistoryEndAnchor {
  readonly anchor: string
  readonly kind: AnchorKind
}

/**
 * Resolve the inclusive visible endpoint of the foldable history.
 * 中文：解析可遗忘历史的包含式可见终点。
 */
export function historyEndAnchor(state: DecayState): HistoryEndAnchor | null {
  const end = compressibleEndIndex(state)
  if (end < 0) return null
  const node = state.nodes[end]!
  if (node.left === null) return null
  const firstSeqs = turnFirstAnchorSeqs(state)
  const lastSeqs = turnLastAnchorSeqs(state)
  const kind = visibleAnchorKindOf(node, firstSeqs, lastSeqs)
  return kind === null ? null : { anchor: node.left, kind }
}

/**
 * Last surface index that may be folded in this request.
 * 中文：本次请求中最后一个允许折叠的 surface 下标。
 */
export function compressibleEndIndex(state: DecayState): number {
  return carrierStartIndex(state) - 1
}

/**
 * Index of the last committed surface node before this step that ends at a
 * balanced tool-call cut. A forced reminder may fold history through this node,
 * even when it lies inside the current turn; the reminder itself follows it.
 * 中文：本 step 之前最后一个位于平衡 tool-call 切点的已落盘 surface 节点。强制提醒可以
 * 折叠到这条消息；即使它在当前回合内，提醒本身也排在它后面。
 */
export function lastBalancedBoundaryIndex(state: DecayState): number | null {
  const cuts = balancedCuts(state)
  for (let index = state.nodes.length - 1; index >= 0; index -= 1) {
    if (cuts[index + 1]) return index
  }
  return null
}

/**
 * End index of the active mid-turn forced reminder in the current turn. The
 * boundary must still exist and still precede the reminder; a stale notice
 * whose boundary was already folded grants no mid-turn permission.
 * 中文：当前回合中途强制提醒的终点下标。边界必须仍然存在且位于提醒之前；边界已被折叠的
 * 旧提醒不再授予中途遗忘权限。
 */
export function activeForcedBoundaryIndex(state: DecayState): number | undefined {
  if (state.openTurn === null) return undefined
  for (let noticeIndex = state.nodes.length - 1; noticeIndex >= 0; noticeIndex -= 1) {
    const notice = state.nodes[noticeIndex]!
    if (notice.rangeEndSeq === undefined || notice.createdAtTurn !== state.openTurn) continue
    const endIndex = state.nodes.findIndex(node => node.seq === notice.rangeEndSeq)
    return endIndex >= 0 && endIndex < noticeIndex ? endIndex : undefined
  }
  return undefined
}

/**
 * Snapshot of the live distilled-memory stack before the protected turn.
 * 中文：受保护当前回合之前存活精炼记忆栈的快照。
 */
export interface SummaryStackStats {
  readonly count: number
  /**
   * Estimated text tokens of all live memory blocks, using the same
   * language-aware text heuristic as message and block estimates.
   * 中文：所有存活精炼记忆块的预计文本 token 数，使用与消息/块估算相同的区分语言文本启发式。
   */
  readonly tokens: number
  readonly firstAnchor: string | null
}

/**
 * Compute the live memory-stack statistics. All summary blocks up to `endIndex`
 * (the protected turn boundary by default) are included, whether or not their
 * cut is selectable.
 * 中文：计算存活精炼记忆栈统计；`endIndex` 之前的摘要块都计入（默认到受保护当前回合
 * 之前），不论其切点是否可选。
 */
export function summaryStackStats(
  state: DecayState,
  endIndex: number = compressibleEndIndex(state),
): SummaryStackStats {
  const end = Math.min(endIndex, state.nodes.length - 1)
  let count = 0
  let tokens = 0
  let firstAnchor: string | null = null
  for (let index = 0; index <= end; index += 1) {
    const node = state.nodes[index]!
    if (!node.block) continue
    count += 1
    tokens += node.summaryTokens
    if (firstAnchor === null && node.left !== null) firstAnchor = node.left
  }
  return { count, tokens, firstAnchor }
}

/**
 * Whether the memory stack exceeds 15% of the effective window (strictly).
 * 中文：精炼记忆栈是否严格超过有效窗口的 15%。
 */
export function memoryStackMergeRequired(
  state: DecayState,
  effectiveWindow: number,
  endIndex?: number,
): boolean {
  if (!(effectiveWindow > 0)) return false
  return summaryStackStats(state, endIndex).tokens > effectiveWindow * MEMORY_STACK_MERGE_RATIO
}

/**
 * Whether an assistant tool call/result pairing cut is balanced before every node and after the tail.
 * 中文：每个节点之前和整个 tail 之后，assistant tool call/result 配对切点是否平衡。
 */
export function balancedCuts(state: DecayState): boolean[] {
  const cuts = new Array<boolean>(state.nodes.length + 1).fill(true)
  let pending = 0
  for (let index = 0; index < state.nodes.length; index += 1) {
    const node = state.nodes[index]!
    pending += node.toolCalls
    if (node.toolResult) pending -= 1
    cuts[index + 1] = pending === 0
    if (pending < 0) {
      throw new DecayError(
        `context-forgetting：surface 第 ${index} 个位置的 tool/result 没有匹配的 tool call；`
        + '重放 surface 不一致，无法遗忘',
      )
    }
  }
  return cuts
}

/**
 * Anchors a compression may start from under the summary-stack rule.
 *
 * `summaries` lists the left anchors of every live summary block up to the
 * fold end. `afterLast` is the first selectable, balanced-cut node after the
 * last summary that displays an `F#` anchor, or after the start of history when
 * no summary exists. Hidden handles are never offered because the model cannot
 * see them.
 * 中文：摘要堆栈规则下允许的压缩起点。
 * `summaries` 列出折叠终点之前每个存活摘要块的左锚点；`afterLast` 是最后一个摘要之后
 * （没有摘要时从历史开头开始）第一个显示 F# 锚点、可作起点且前切点平衡的节点。隐藏
 * 句柄不作为起点，因为模型看不到它。
 */
export interface CompressionStarts {
  readonly summaries: readonly string[]
  readonly afterLast: string | null
}

/**
 * Compute the allowed `from` anchors for one replay state.
 * 中文：为一个重放状态计算允许的 `from` 锚点。
 */
export function allowedCompressionStarts(
  state: DecayState,
  endIndex: number = compressibleEndIndex(state),
): CompressionStarts {
  const end = Math.min(endIndex, state.nodes.length - 1)
  const cuts = balancedCuts(state)
  const firstSeqs = turnFirstAnchorSeqs(state)
  const lastSeqs = turnLastAnchorSeqs(state)
  const summaries: string[] = []
  let lastSummaryIndex = -1
  for (let index = 0; index <= end; index += 1) {
    const node = state.nodes[index]!
    if (!node.block) continue
    if (node.left === null) continue
    if (cuts[index]) summaries.push(node.left)
    lastSummaryIndex = index
  }
  let afterLast: string | null = null
  for (let index = Math.max(0, lastSummaryIndex + 1); index <= end; index += 1) {
    const node = state.nodes[index]!
    if (node.left !== null
      && isSelectableNode(node)
      && cuts[index]
      && visibleAnchorKindOf(node, firstSeqs, lastSeqs) === 'F') {
      afterLast = node.left
      break
    }
  }
  return { summaries, afterLast }
}

/**
 * Restrict allowed starts to the oldest live memory anchor for a forced merge.
 * 中文：强制合并时，将允许起点限制为最早存活的精炼记忆锚点。
 */
export function oldestMemoryOnlyStarts(starts: CompressionStarts): CompressionStarts {
  const first = starts.summaries[0]
  return first === undefined
    ? { summaries: [], afterLast: null }
    : { summaries: [first], afterLast: null }
}

/**
 * Resolve one compression start against the current replay state. The end is
 * the protected turn boundary by default; a forced mid-turn reminder passes its
 * own pre-reminder boundary instead.
 * 中文：针对当前重放状态解析一个压缩起点；默认终点是受保护当前回合之前的最后一个
 * 可压缩节点，中途强制提醒会传入自己的提醒前边界。
 */
export function resolveSpan(
  state: DecayState,
  requestedFrom: string,
  allowedStarts?: CompressionStarts,
  endIndex?: number,
): ResolvedSpan {
  const startIndex = state.nodes.findIndex(node => node.left === requestedFrom)
  if (startIndex < 0) {
    throw new DecayError(
      `forget：找不到锚点 “${requestedFrom}”；请使用当前请求中的 S# 精炼记忆锚点或 F# 可用起点锚点。`,
    )
  }
  const customEnd = endIndex !== undefined
  const compressibleEnd = endIndex === undefined
    ? compressibleEndIndex(state)
    : Math.min(endIndex, state.nodes.length - 1)
  if (compressibleEnd < 0) {
    throw new DecayError(customEnd
      ? 'forget：提醒前没有可遗忘的历史。'
      : 'forget：当前还没有可遗忘的历史（当前轮受保护）')
  }
  if (startIndex > compressibleEnd) {
    throw new DecayError(customEnd
      ? 'forget：所选起点在允许的遗忘范围之后；请使用当前提醒列出的起点。'
      : 'forget：当前轮开始前没有可遗忘历史；等当前轮结束再遗忘。')
  }
  const cuts = balancedCuts(state)
  const allowed = allowedStarts ?? allowedCompressionStarts(state, compressibleEnd)
  const allowedSet = new Set([
    ...allowed.summaries,
    ...allowed.afterLast === null ? [] : [allowed.afterLast],
  ])
  if (!cuts[startIndex]) {
    const blocked = state.nodes[startIndex]!
    const firstSeqs = turnFirstAnchorSeqs(state)
    const lastSeqs = turnLastAnchorSeqs(state)
    const blockedKind = visibleAnchorKindOf(blocked, firstSeqs, lastSeqs)
    const blockedLabel = blockedKind === null ? `#${requestedFrom}` : formatAnchor(requestedFrom, blockedKind)
    const label = blocked.role === 'tool' ? 'tool 结果锚点' : '会切开 tool call 与结果的锚点'
    const previous = previousSelectableLeft(state, startIndex, cuts, allowedSet)
    const next = previous === null ? nextSelectableLeft(state, startIndex, compressibleEnd, cuts, allowedSet) : null
    const suggestion = previous !== null
      ? `请改用前一个可作起点的锚点 ${anchorLabel(state, previous, firstSeqs, lastSeqs)}。`
      : next !== null
        ? `请改用后一个可作起点的锚点 ${anchorLabel(state, next, firstSeqs, lastSeqs)}。`
        : '当前没有可作起点的锚点。'
    throw new DecayError(
      `forget：“from” ${blockedLabel} 是 ${label}，不能作起点；${suggestion}`,
    )
  }
  if (!cuts[compressibleEnd + 1]) {
    throw new DecayError('forget：遗忘终点之后还有未到齐的 tool 结果；请等这些结果到齐后再遗忘。')
  }
  const end = compressibleEnd
  const shadowed = state.nodes.slice(startIndex, end + 1)
  const firstVisible = shadowed.find(node => node.left !== null)
  if (firstVisible === undefined || firstVisible.left === null) {
    throw new DecayError('forget：遗忘区间中没有可被模型寻址的内容')
  }
  const last = shadowed[shadowed.length - 1]!
  const right = last.block ? last.right : nextVisibleLeft(state, end + 1)
  return {
    startIndex,
    endIndex: end,
    from: firstVisible.left,
    to: right,
    shadowed,
    shadowedTokens: shadowed.reduce((sum, node) => sum + node.tokens, 0),
  }
}

/**
 * Render one available start in the error path: `S#` for a summary block,
 * `F#` for a turn's first or completed-final message, or a bare internal handle
 * otherwise.
 * 中文：错误路径中的起点展示：摘要块为 S#，回合首条或已结束回合末条消息为 F#，其余用裸内部句柄。
 */
function anchorLabel(
  state: DecayState,
  anchor: string,
  firstSeqs: ReadonlySet<number>,
  lastSeqs: ReadonlySet<number>,
): string {
  const node = state.nodes.find(candidate => candidate.left === anchor)
  if (node === undefined) return `#${anchor}`
  const kind = visibleAnchorKindOf(node, firstSeqs, lastSeqs)
  return kind === null ? `#${anchor}` : formatAnchor(anchor, kind)
}

/**
 * Left anchor of the next surface node at or after `fromIndex`.
 * 中文：`fromIndex` 及其之后第一个 surface 节点的左锚点。
 */
function nextVisibleLeft(state: DecayState, fromIndex: number): string | null {
  for (let index = fromIndex; index < state.nodes.length; index += 1) {
    const node = state.nodes[index]!
    if (node.left !== null) return node.left
  }
  return null
}

/**
 * Nearest selectable anchor before `beforeIndex` whose preceding cut is balanced.
 * 中文：`beforeIndex` 之前最近一个可作起点、且其前切点已平衡的锚点。
 */
function previousSelectableLeft(
  state: DecayState,
  beforeIndex: number,
  cuts: readonly boolean[],
  allowed?: ReadonlySet<string>,
): string | null {
  for (let index = beforeIndex - 1; index >= 0; index -= 1) {
    const node = state.nodes[index]!
    if (node.left === null || !isSelectableNode(node) || !cuts[index]) continue
    if (allowed !== undefined && !allowed.has(node.left)) continue
    return node.left
  }
  return null
}

/**
 * Nearest selectable anchor after `afterIndex` and at or before `endIndex`.
 * 中文：`afterIndex` 之后、`endIndex` 之前最近一个可作起点的锚点。
 */
function nextSelectableLeft(
  state: DecayState,
  afterIndex: number,
  endIndex: number,
  cuts: readonly boolean[],
  allowed?: ReadonlySet<string>,
): string | null {
  for (let index = afterIndex + 1; index <= endIndex; index += 1) {
    const node = state.nodes[index]!
    if (node.left === null || !isSelectableNode(node) || !cuts[index]) continue
    if (allowed !== undefined && !allowed.has(node.left)) continue
    return node.left
  }
  return null
}

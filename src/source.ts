/**
 * Message-source identity owned by this plugin.
 *
 * The chat presentation derives its context-row producer label from
 * `source.kind`; new messages therefore use the current name. Older Sessions
 * that still carry the previous name remain readable for replay and display.
 * 中文：本插件拥有的消息 source 身份。聊天展示从 `source.kind` 取上下文行的
 * 生产者名称，因此新消息使用当前名称；仍携带旧名称的旧会话继续可读取、重放与显示。
 */

/**
 * Source kind written on new notices and distilled-memory messages.
 * 中文：新提醒与精炼记忆消息写入的 source.kind。
 */
export const CONTEXT_SOURCE_KIND = 'context-forgetting'

const LEGACY_SOURCE_KIND = 'context-decay'

/**
 * Whether a source kind belongs to this plugin's context messages, including
 * the legacy value retained for replaying older Sessions.
 * 中文：source.kind 是否属于本插件的上下文消息；包含旧会话兼容的旧值。
 */
export function isContextSourceKind(value: unknown): boolean {
  return value === CONTEXT_SOURCE_KIND || value === LEGACY_SOURCE_KIND
}

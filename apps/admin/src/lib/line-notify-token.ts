// 社内の通知専用グループに参加している公式LINEの、アクセストークンを返す。
// 通知グループには「補助金の窓口」の公式LINE(account='hojokin')が参加しているため、既定はそちら。
// LINE_NOTIFY_GROUP_ACCOUNT=main にすると、既存(Salud本体)の公式LINEのトークンで送る。
export function notifyGroupToken(): string | null {
  const main    = process.env.LINE_CHANNEL_ACCESS_TOKEN ?? null
  const hojokin = process.env.LINE_HOJOKIN_CHANNEL_ACCESS_TOKEN ?? null
  return process.env.LINE_NOTIFY_GROUP_ACCOUNT === 'main' ? main : (hojokin ?? main)
}

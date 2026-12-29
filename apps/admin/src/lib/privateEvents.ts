// システムに表示しない私用の予定（G＝ゴルフ、S＝サウナ）。件名がこれだけのものが対象
export function isPrivateEventTitle(title: string): boolean {
  return /^(g|s|ゴルフ|サウナ)$/i.test(title.normalize('NFKC').trim())
}

import { JIZOKUKA_FACTS } from './facts/jizokuka'
import { SHINMONO_FACTS } from './facts/shinmono'
import { SHINMONO_KOFU_FACTS } from './facts/shinmono-kofu'
import { SHORYOKUKA_FACTS } from './facts/shoryokuka'

// コラムを自動生成できる補助金。「事実の根拠(facts)」がある補助金だけを書く。
// 省力化投資補助金・事業承継M&A補助金・AI関連は、公募要領などの根拠テキストを足したら追加する。
import type { ColumnSubsidyInput } from '@salud/ai'
export type ColumnSubsidy = ColumnSubsidyInput

export const COLUMN_SUBSIDIES: ColumnSubsidy[] = [
  {
    key: 'jizokuka',
    name: '小規模事業者持続化補助金（一般型 通常枠・第20回）',
    facts: JIZOKUKA_FACTS,
    practicalNotes: [
      '・事業支援計画書（様式4）の発行にあたっての面談は、商工会地区だけでなく、商工会議所地区でも、事前の相談や面談を求められることが多い（公募要領には商工会議所地区の面談の記載はない）。',
      '・面談はオンラインで対応する窓口もあるが、対応は地域（窓口）によって異なる。早めに地域の窓口へ連絡して確認するよう案内する。',
      '・見積書の取得（見積依頼）は「発注」にあたらない。発注・契約とみなされるのは、注文書の発行や契約の締結など、取引を確定させる行為。どの時点から発注・契約とみなされるか迷う場合は事務局へ確認するよう案内する（公募要領に明記はない）。',
      '・交付決定の日付は公募要領に書かれていない。採択発表から概ね1〜2か月という目安のみで、日程は変わる場合がある、と書く（断定しない）。',
    ].join('\n'),
    sourceLabel: '小規模事業者持続化補助金＜一般型 通常枠＞ 第20回公募 公募要領',
    sourceUrl: 'https://salud-web.jp/jizokuka/',
    checkedAt: '2026-10-08',
    relatedPath: '/jizokuka/',
  },
  {
    key: 'shinmono',
    name: '新事業進出・ものづくり商業サービス補助金（第2回公募）',
    practicalNotes: '・第2回公募の日程: 公募開始2026年11月2日(月)、申請受付2026年11月30日(月)15:00、応募締切2026年12月25日(金)15:00(厳守)、採択発表は令和9年3月下旬の予定。' +
      '\n・第1回公募(締切2026年10月30日)は終了済み。第1回の日程や締切は書かない。' +
      '\n・補助上限額・補助率は第1回と第2回で変更なし。',
    facts: SHINMONO_FACTS + '\n\n【以下は同補助金の交付規程(令和8年12月14日)。採択後の手続き・補助対象経費・返還等はこちらも根拠にしてよい】\n' + SHINMONO_KOFU_FACTS,
    sourceLabel: '新事業進出・ものづくり商業サービス補助金 公募要領（第2回・1.0版、令和8年11月）・交付規程（令和8年12月14日）',
    sourceUrl: 'https://shinjigyou-monodukuri.smrj.go.jp/',
    checkedAt: '2026-12-18',
    relatedPath: '/shinjigyo-monodukuri-hojokin-1kai/',
  },
  {
    key: 'shoryokuka',
    name: '中小企業省力化投資補助金（一般型・第9回公募）',
    facts: SHORYOKUKA_FACTS,
    practicalNotes: '・第9回の申請受付開始日・締切日は公募要領に記載がない。公式スケジュールでは「申請受付開始2026年12月上旬(予定)、公募締切2026年12月下旬(予定)、採択発表2027年3月下旬(調整中)」と案内されている(2026-11-06時点)。日付は「予定」と明記し、確定日は公式サイトで確認するよう案内する。\n・第8回公募は2026年10月16日に締切済み。第8回の内容は書かない。\n・事業実施期間は、第9回は交付決定日から14か月以内(採択発表日から16か月以内)。第8回の17か月/19か月と混同しない。',
    sourceLabel: '中小企業省力化投資補助事業（一般型）公募要領（第9回公募・2026年11月4日公開）',
    sourceUrl: 'https://shoryokuka.smrj.go.jp/ippan/',
    checkedAt: '2026-11-06',
    relatedPath: '/',
  },
]

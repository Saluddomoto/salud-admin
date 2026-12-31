// 補助金事業の二段階の目標（固め・最大）と、市場の採択率。
// 最大は売上管理の目標設定（revenue_category_targets）の件数。固めと市場の値はここで持つ。
export type SubsidyPlan = {
  floorCount: number // 固めの採択件数
  apply?: [number, number] // 年間の申請件数（固め・最大）
  rate?: number // 目標に使っている採択率
  market?: { rate: number; source: string }
}

export const SUBSIDY_PLANS: Record<number, Record<string, SubsidyPlan>> = {
  2027: {
    '持続化補助金': { floorCount: 14, apply: [24, 39], rate: 0.6, market: { rate: 0.472, source: '第19回（2026年7月発表）' } },
    '省力化補助金': { floorCount: 7, apply: [12, 18], rate: 0.6, market: { rate: 0.48, source: '一般型 第7回（2026年11月発表）' } },
    // 後継制度の採択結果がまだ無いため、新事業進出 第4回33.9%とものづくり 第23次35.1%を基にした値
    '新事業進出・ものづくり商業サービス補助金': { floorCount: 5, apply: [12, 18], rate: 0.4, market: { rate: 0.34, source: '旧2制度の最終回（新事業進出33.9%・ものづくり35.1%）' } },
    'その他補助金': { floorCount: 1 },
  },
}

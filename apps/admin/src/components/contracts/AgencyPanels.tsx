'use client'

import { useState } from 'react'
import { compareWithAgency, findAgency, valuesFromAgency, type PartnerKind } from '@/lib/agencyContract'
import type { ContractField } from '@/lib/contractTemplates'
import type { DbPartnerAgency } from '@/lib/db'

const label = (a: DbPartnerAgency) => `${a.company_name}${a.contact_person ? `（${a.contact_person}）` : ''}`

// 代理店登録フォームの回答を選んで、契約書の項目を自動で埋める
export function AgencyFillPicker({ agencies, kind, fields, onFill }: {
  agencies: DbPartnerAgency[]
  kind: PartnerKind
  fields: ContractField[]
  onFill: (values: Record<string, string>) => void
}) {
  const [agencyId, setAgencyId] = useState('')
  if (agencies.length === 0) return null

  const fill = (id: string) => {
    setAgencyId(id)
    const agency = agencies.find(a => a.id === id)
    if (agency) onFill(valuesFromAgency(fields, agency, kind))
  }

  return (
    <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
      <label className="block text-xs font-medium text-slate-500">代理店登録フォームの回答から入力（名義・住所・代表者を自動で埋めます）</label>
      <select value={agencyId} onChange={e => fill(e.target.value)} className="input text-sm">
        <option value="" disabled>回答を選択...</option>
        {agencies.map(a => <option key={a.id} value={a.id}>{label(a)}</option>)}
      </select>
    </div>
  )
}

// 契約書の内容をフォームの回答と突き合わせる（署名依頼を送る前の確認用）
export function AgencyCheck({ agencies, fields, values }: {
  agencies: DbPartnerAgency[]
  fields: ContractField[]
  values: Record<string, string>
}) {
  const agency = findAgency(fields, values, agencies)
  if (!agency) {
    return <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">代理店登録フォームに、この相手先の回答が見つかりません。</p>
  }
  const rows = compareWithAgency(fields, values, agency)
  return (
    <div className="space-y-2 rounded-lg border border-slate-200 p-3 text-xs">
      <p className="font-semibold text-slate-700">アンケート回答との照合：{label(agency)}</p>
      {rows.map(r => (
        <div key={r.item} className={`rounded-md px-2 py-1.5 ${r.ok ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-900'}`}>
          <p className="font-medium">{r.ok ? '✓ 一致' : '⚠ 要確認'}　{r.item}</p>
          <p>契約書：{r.contract || '（空欄）'}</p>
          {!r.ok && <p>回答　：{r.form || '（未回答）'}</p>}
          {r.note && <p>{r.note}</p>}
        </div>
      ))}
      <p className="text-slate-600">署名依頼の送付先：<span className="select-all font-medium">{agency.email ?? '（未回答）'}</span></p>
    </div>
  )
}

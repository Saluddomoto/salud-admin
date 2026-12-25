// パートナー契約書と、代理店登録フォームの回答（partner_agencies）の差し込み・照合。
import type { ContractField } from '@/lib/contractTemplates'
import type { DbPartnerAgency } from '@/lib/db'

// ひな形は「法人用」と「個人事業主用」が別（キーの末尾で判別する）
export type PartnerKind = 'corporate' | 'individual'
export const kindOfTemplate = (key: string): PartnerKind => key.endsWith('_individual') ? 'individual' : 'corporate'

const isAddress = (f: ContractField) => f.type === 'text' && f.label.includes('住所')
const isPerson = (f: ContractField) => f.type === 'text' && /代表者|契約者/.test(f.label)
const isName = (f: ContractField) => f.type === 'text' && !isAddress(f) && !isPerson(f) && /会社名|名称|氏名/.test(f.label)

// 空白の有無や全角・半角の違いは、同じものとして扱う
const norm = (s: string | null | undefined) => (s ?? '').normalize('NFKC').replace(/[\s‐－―ー-]/g, '').toLowerCase()

// 個人事業主用の相手先名。屋号があれば「屋号　氏名」。法人格のある名前は屋号として扱わず、氏名だけにする
function individualName(agency: DbPartnerAgency): string {
  const person = agency.contact_person ?? ''
  const trade = agency.company_name
  if (/法人|会社|[(（]未回答/.test(trade) || norm(trade) === norm(person)) return person
  return [trade, person].filter(Boolean).join('　')
}

// フォームの回答から差し込み値を作る
export function valuesFromAgency(fields: ContractField[], agency: DbPartnerAgency, kind: PartnerKind): Record<string, string> {
  const values: Record<string, string> = {}
  const person = agency.contact_person ?? ''
  for (const f of fields) {
    if (isAddress(f)) values[f.token] = agency.address ?? ''
    else if (isPerson(f)) values[f.token] = kind === 'corporate' ? person : ''
    else if (isName(f)) values[f.token] = kind === 'corporate' ? agency.company_name : individualName(agency)
    else if (f.type === 'select') {
      const word = kind === 'corporate' ? '法人' : '個人'
      const option = f.options?.find(o => o.label.includes(word))
      if (option) values[f.token] = option.label
    }
  }
  return values
}

// 契約書の相手先名から、対応しそうな回答を探す
export function findAgency(fields: ContractField[], values: Record<string, string>, agencies: DbPartnerAgency[]): DbPartnerAgency | undefined {
  const names = fields.filter(f => isName(f) || isPerson(f)).map(f => norm(values[f.token])).filter(Boolean)
  return agencies.find(a => names.includes(norm(a.company_name)) || names.includes(norm(individualName(a))))
    ?? agencies.find(a => names.includes(norm(a.contact_person)))
}

export type CheckRow = { item: string; contract: string; form: string; ok: boolean; note?: string }

export function compareWithAgency(fields: ContractField[], values: Record<string, string>, agency: DbPartnerAgency): CheckRow[] {
  const rows: CheckRow[] = []
  for (const f of fields) {
    const contract = values[f.token] ?? ''
    if (isName(f)) {
      const corporate = norm(contract) === norm(agency.company_name)
      const individual = !corporate && norm(contract) !== ''
        && [agency.contact_person, individualName(agency)].some(n => norm(contract) === norm(n))
      rows.push({
        item: '相手先の名義',
        contract,
        form: individual ? individualName(agency) : agency.company_name,
        ok: corporate || individual,
        note: individual ? `個人名義です（回答の会社名は「${agency.company_name}」）` : undefined,
      })
    } else if (isAddress(f)) {
      rows.push({ item: '住所', contract, form: agency.address ?? '', ok: norm(contract) !== '' && norm(contract) === norm(agency.address) })
    } else if (isPerson(f) && contract) {
      rows.push({ item: '代表者名', contract, form: `${agency.contact_person ?? ''}（ご担当者名）`, ok: norm(contract) === norm(agency.contact_person) })
    }
  }
  return rows
}
